import type { AuditLog, EventItem, GuestEntry, OutboxItem, StaffMember } from '../types';
import { db, type MediaItem } from './db';

export const LOCAL_BACKUP_FORMAT = 'bukutamu.mobile-backup';
export const LOCAL_BACKUP_VERSION = 1;
export const LOCAL_BACKUP_MAX_BYTES = 32 * 1024 * 1024;
export const LOCAL_BACKUP_MIN_PASSPHRASE_LENGTH = 12;
const PBKDF2_ITERATIONS = 310_000;
const AAD = new TextEncoder().encode(`${LOCAL_BACKUP_FORMAT}:${LOCAL_BACKUP_VERSION}`);

interface BackupMedia {
  id: string;
  ownerId: string;
  eventId: string;
  remotePath?: string;
  blob: { type: string; base64: string };
  createdAt: string;
}

interface LocalBackupPayload {
  format: typeof LOCAL_BACKUP_FORMAT;
  version: typeof LOCAL_BACKUP_VERSION;
  appId: 'id.bukutamu.app';
  ownerId: string;
  createdAt: string;
  data: {
    events: EventItem[];
    guests: GuestEntry[];
    staff: StaffMember[];
    outbox: OutboxItem[];
    auditLogs: AuditLog[];
    media: BackupMedia[];
  };
}

interface BackupEnvelope {
  format: typeof LOCAL_BACKUP_FORMAT;
  version: typeof LOCAL_BACKUP_VERSION;
  encrypted: true;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  cipher: 'AES-256-GCM';
  iv: string;
  ciphertext: string;
}

export interface LocalBackupFile {
  filename: string;
  contents: string;
  recordCounts: Record<keyof LocalBackupPayload['data'], number>;
}

export interface LocalBackupRestoreResult {
  added: Record<keyof LocalBackupPayload['data'], number>;
  skippedExisting: Record<keyof LocalBackupPayload['data'], number>;
  syncableOutbox: number;
  quarantinedOutbox: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function assertPassphrase(passphrase: string): void {
  if (passphrase.length < LOCAL_BACKUP_MIN_PASSPHRASE_LENGTH || passphrase.length > 128) {
    throw new Error(`Gunakan frasa sandi backup ${LOCAL_BACKUP_MIN_PASSPHRASE_LENGTH}–128 karakter.`);
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(value: string, maximumBytes: number): Uint8Array {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
    || value.length > Math.ceil(maximumBytes / 3) * 4 + 8) throw new Error('File backup rusak atau ukurannya tidak didukung.');
  let binary: string;
  try { binary = atob(value); } catch { throw new Error('File backup rusak atau ukurannya tidak didukung.'); }
  if (binary.length > maximumBytes) throw new Error('File backup melebihi batas ukuran perangkat.');
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

function base64ToBlob(encoded: string, type: string): Blob {
  return new Blob([base64ToBytes(encoded, LOCAL_BACKUP_MAX_BYTES)], { type });
}

async function deriveBackupKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function safeGuest(guest: GuestEntry): GuestEntry {
  const record = { ...guest };
  delete record.lastSyncError;
  return record;
}

function safeOutbox(item: OutboxItem): OutboxItem {
  const record = { ...item, payload: safeGuest(item.payload) };
  delete record.lastError;
  return record;
}

async function readAccountData(ownerId: string, createdAt: string): Promise<LocalBackupPayload> {
  const [events, allGuests, outbox, auditLogs, allMedia] = await Promise.all([
    db.events.where('ownerId').equals(ownerId).toArray(),
    db.guests.where('ownerId').equals(ownerId).toArray(),
    db.outbox.where('ownerId').equals(ownerId).toArray(),
    db.auditLogs.where('ownerId').equals(ownerId).toArray(),
    db.media.where('ownerId').equals(ownerId).toArray(),
  ]);
  const eventIds = new Set(events.map((event) => event.id));
  const guests = allGuests.filter((guest) => eventIds.has(guest.eventId));
  const media = allMedia.filter((item) => eventIds.has(item.eventId));
  const staff = (await db.staff.toArray()).filter((member) => eventIds.has(member.eventId));
  const encodedMedia: BackupMedia[] = await Promise.all(media.map(async (item: MediaItem) => ({
    id: item.id,
    ownerId: item.ownerId,
    eventId: item.eventId,
    ...(item.remotePath ? { remotePath: item.remotePath } : {}),
    blob: { type: item.blob.type || 'application/octet-stream', base64: await blobToBase64(item.blob) },
    createdAt: item.createdAt,
  })));
  return {
    format: LOCAL_BACKUP_FORMAT,
    version: LOCAL_BACKUP_VERSION,
    appId: 'id.bukutamu.app',
    ownerId,
    createdAt,
    data: {
      events,
      guests: guests.map(safeGuest),
      staff,
      outbox: outbox.map(safeOutbox),
      auditLogs,
      media: encodedMedia,
    },
  };
}

function validatePayload(value: unknown, expectedOwnerId: string): LocalBackupPayload {
  if (!isRecord(value) || value.format !== LOCAL_BACKUP_FORMAT || value.version !== LOCAL_BACKUP_VERSION
    || value.appId !== 'id.bukutamu.app' || value.ownerId !== expectedOwnerId || !isRecord(value.data)) {
    throw new Error('Backup ini bukan milik akun atau versi aplikasi yang sedang dipulihkan.');
  }
  const data = value.data;
  const tables = ['events', 'guests', 'staff', 'outbox', 'auditLogs', 'media'] as const;
  if (tables.some((table) => !Array.isArray(data[table]))) throw new Error('Struktur file backup tidak lengkap.');
  if ((data.events as unknown[]).length > 10_000 || (data.guests as unknown[]).length > 150_000
    || (data.staff as unknown[]).length > 50_000 || (data.outbox as unknown[]).length > 100_000
    || (data.auditLogs as unknown[]).length > 150_000 || (data.media as unknown[]).length > 20_000) {
    throw new Error('File backup berisi terlalu banyak baris untuk dipulihkan dengan aman.');
  }

  const validEvents = (data.events as unknown[]).filter((event): event is Record<string, unknown> => isRecord(event)
    && typeof event.id === 'string' && event.id.length <= 100 && event.ownerId === expectedOwnerId);
  if (validEvents.length !== (data.events as unknown[]).length) throw new Error('File backup memuat acara yang tidak valid.');
  const eventIds = new Set(validEvents.map((event) => String(event.id)));
  const ensureUnique = (rows: unknown[], label: string, keyOf: (row: Record<string, unknown>) => string | null) => {
    const keys = new Set<string>();
    for (const row of rows) {
      if (!isRecord(row)) throw new Error(`File backup memuat ${label} yang tidak valid.`);
      const key = keyOf(row);
      if (!key || keys.has(key)) throw new Error(`File backup memuat ID ${label} yang kosong atau duplikat.`);
      keys.add(key);
    }
  };
  const requireString = (record: Record<string, unknown>, key: string, max = 1000) =>
    typeof record[key] === 'string' && (record[key] as string).length <= max;
  const validGuest = (row: unknown, requireKnownEvent = true): row is Record<string, unknown> => isRecord(row)
    && typeof row.id === 'string' && row.id.length <= 100 && row.ownerId === expectedOwnerId
    && typeof row.eventId === 'string' && row.eventId.length <= 100 && (!requireKnownEvent || eventIds.has(row.eventId))
    && requireString(row, 'idempotencyKey', 100) && Boolean(row.idempotencyKey)
    && requireString(row, 'guestName', 200) && requireString(row, 'origin', 300)
    && Number.isInteger(row.attendeeCount) && (row.attendeeCount as number) >= 1 && (row.attendeeCount as number) <= 100_000
    && ['staff', 'self'].includes(String(row.inputMethod))
    && ['PENDING', 'SYNCED', 'FAILED'].includes(String(row.syncStatus))
    && requireString(row, 'arrivedAt', 100) && requireString(row, 'createdAt', 100);
  for (const event of validEvents) {
    if (!requireString(event, 'name', 200) || !requireString(event, 'type', 100)
      || !requireString(event, 'organizer', 300) || !requireString(event, 'startsAt', 100)
      || !requireString(event, 'location', 500) || !requireString(event, 'description', 10_000)
      || !requireString(event, 'publicSlug', 200) || !['active', 'completed', 'archived', 'disabled'].includes(String(event.status))
      || typeof event.selfServiceEnabled !== 'boolean' || !Array.isArray(event.profiles) || event.profiles.length > 1000) {
      throw new Error('File backup memuat acara yang tidak valid.');
    }
    for (const profile of event.profiles) {
      if (!isRecord(profile) || typeof profile.id !== 'string' || profile.id.length > 100
        || profile.eventId !== event.id || !requireString(profile, 'name', 200)
        || !requireString(profile, 'roleLabel', 200) || !Number.isInteger(profile.position)) {
        throw new Error('File backup memuat profil acara yang tidak valid.');
      }
    }
  }
  ensureUnique(data.events as unknown[], 'acara', (row) => typeof row.id === 'string' ? row.id : null);
  ensureUnique(data.events as unknown[], 'tautan acara', (row) => typeof row.publicSlug === 'string' ? row.publicSlug : null);
  ensureUnique(data.guests as unknown[], 'tamu', (row) => typeof row.id === 'string' ? row.id : null);
  ensureUnique(data.guests as unknown[], 'kunci idempotensi tamu', (row) => typeof row.idempotencyKey === 'string' ? row.idempotencyKey : null);
  if (!(data.guests as unknown[]).every((row) => validGuest(row))) throw new Error('File backup memuat data tamu yang tidak valid.');

  const guestById = new Map((data.guests as GuestEntry[]).map((guest) => [guest.id, guest]));
  for (const row of data.outbox as unknown[]) {
    if (!isRecord(row) || typeof row.id !== 'string' || row.id.length > 100
      || row.ownerId !== expectedOwnerId || typeof row.eventId !== 'string' || row.eventId.length > 100
      || row.operation !== 'guest.insert' || !['PENDING', 'SYNCED', 'FAILED'].includes(String(row.status))
      || (row.restoredFromBackup !== undefined && typeof row.restoredFromBackup !== 'boolean')
      || !Number.isInteger(row.attempts) || (row.attempts as number) < 0
      || !requireString(row, 'deviceId', 200) || !requireString(row, 'nextAttemptAt', 100)
      || !requireString(row, 'createdAt', 100) || !requireString(row, 'updatedAt', 100)
      || !validGuest(row.payload, false) || row.payload.eventId !== row.eventId) {
      throw new Error('File backup memuat antrean yang tidak valid.');
    }
    const pairedGuest = guestById.get(String(row.payload.id));
    if (pairedGuest && (pairedGuest.eventId !== row.eventId || pairedGuest.idempotencyKey !== row.payload.idempotencyKey)) {
      throw new Error('Antrean backup tidak cocok dengan catatan tamu yang dipulihkan.');
    }
  }
  ensureUnique(data.outbox as unknown[], 'antrean', (row) => typeof row.id === 'string' ? row.id : null);
  ensureUnique(data.outbox as unknown[], 'kunci idempotensi antrean', (row) =>
    isRecord(row.payload) && typeof row.payload.idempotencyKey === 'string' ? row.payload.idempotencyKey : null);
  for (const row of data.auditLogs as unknown[]) {
    if (!isRecord(row) || typeof row.id !== 'string' || row.id.length > 100 || row.ownerId !== expectedOwnerId
      || (row.eventId !== undefined && (typeof row.eventId !== 'string' || row.eventId.length > 100))
      || !requireString(row, 'actorId', 200) || !requireString(row, 'actorName', 200)
      || !requireString(row, 'action', 200) || !requireString(row, 'entityType', 100)
      || !requireString(row, 'entityId', 200) || !requireString(row, 'summary', 2000)
      || !requireString(row, 'createdAt', 100)) {
      throw new Error('File backup memuat audit yang tidak cocok dengan akun/acara.');
    }
  }
  ensureUnique(data.auditLogs as unknown[], 'audit', (row) => typeof row.id === 'string' ? row.id : null);
  for (const row of data.staff as unknown[]) {
    if (!isRecord(row) || typeof row.id !== 'string' || row.id.length > 100
      || typeof row.eventId !== 'string' || !eventIds.has(row.eventId)
      || !requireString(row, 'name', 200) || !requireString(row, 'email', 320)
      || !['manager', 'staff', 'viewer'].includes(String(row.role))
      || !['active', 'invited', 'revoked'].includes(String(row.status))
      || typeof row.canManageGuests !== 'boolean' || typeof row.canExport !== 'boolean'
      || !requireString(row, 'invitedAt', 100)) throw new Error('File backup memuat petugas yang tidak cocok dengan acara.');
  }
  ensureUnique(data.staff as unknown[], 'petugas', (row) => typeof row.id === 'string' ? row.id : null);
  for (const row of data.media as unknown[]) {
    if (!isRecord(row) || typeof row.id !== 'string' || row.id.length > 100
      || row.ownerId !== expectedOwnerId || typeof row.eventId !== 'string' || !eventIds.has(row.eventId)
      || !requireString(row, 'createdAt', 100) || !isRecord(row.blob)
      || typeof row.blob.type !== 'string' || row.blob.type.length > 200 || typeof row.blob.base64 !== 'string'
      || (row.remotePath !== undefined && (typeof row.remotePath !== 'string' || row.remotePath.length > 1000))) {
      throw new Error('File backup memuat media yang tidak cocok dengan akun/acara.');
    }
    base64ToBytes(row.blob.base64, LOCAL_BACKUP_MAX_BYTES);
  }
  ensureUnique(data.media as unknown[], 'media', (row) => typeof row.id === 'string' ? row.id : null);
  return value as unknown as LocalBackupPayload;
}

export async function createEncryptedLocalBackup(
  ownerId: string,
  passphrase: string,
  now = new Date(),
): Promise<LocalBackupFile> {
  if (!ownerId) throw new Error('Akun belum siap untuk backup.');
  assertPassphrase(passphrase);
  const payload = await readAccountData(ownerId, now.toISOString());
  const plaintext = encoder.encode(JSON.stringify(payload));
  if (plaintext.byteLength > LOCAL_BACKUP_MAX_BYTES) throw new Error('Backup melebihi batas 32 MB. Sinkronkan foto atau buat backup lebih kecil.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(passphrase, salt);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, plaintext));
  const envelope: BackupEnvelope = {
    format: LOCAL_BACKUP_FORMAT,
    version: LOCAL_BACKUP_VERSION,
    encrypted: true,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    cipher: 'AES-256-GCM',
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(ciphertext),
  };
  const contents = JSON.stringify(envelope);
  const fileBytes = encoder.encode(contents).byteLength;
  if (fileBytes > LOCAL_BACKUP_MAX_BYTES) throw new Error('File backup terenkripsi melebihi batas 32 MB. Hapus media lama atau ekspor data lebih kecil.');
  const date = now.toISOString().slice(0, 10);
  return {
    filename: `bukutamu-backup-${date}.json`,
    contents,
    recordCounts: {
      events: payload.data.events.length,
      guests: payload.data.guests.length,
      staff: payload.data.staff.length,
      outbox: payload.data.outbox.length,
      auditLogs: payload.data.auditLogs.length,
      media: payload.data.media.length,
    },
  };
}

export async function decryptLocalBackup(contents: string, ownerId: string, passphrase: string): Promise<LocalBackupPayload> {
  assertPassphrase(passphrase);
  if (!ownerId || encoder.encode(contents).byteLength > LOCAL_BACKUP_MAX_BYTES) throw new Error('File backup melebihi batas ukuran atau akun belum siap.');
  let envelope: unknown;
  try { envelope = JSON.parse(contents); } catch { throw new Error('File backup bukan JSON yang valid.'); }
  if (!isRecord(envelope) || envelope.format !== LOCAL_BACKUP_FORMAT || envelope.version !== LOCAL_BACKUP_VERSION
    || envelope.encrypted !== true || envelope.kdf !== 'PBKDF2-SHA256' || envelope.iterations !== PBKDF2_ITERATIONS
    || envelope.cipher !== 'AES-256-GCM' || typeof envelope.salt !== 'string'
    || typeof envelope.iv !== 'string' || typeof envelope.ciphertext !== 'string') {
    throw new Error('Format backup tidak dikenal atau versinya tidak didukung.');
  }
  const salt = base64ToBytes(envelope.salt, 16);
  const iv = base64ToBytes(envelope.iv, 12);
  const ciphertext = base64ToBytes(envelope.ciphertext, LOCAL_BACKUP_MAX_BYTES);
  if (salt.byteLength !== 16 || iv.byteLength !== 12 || ciphertext.byteLength < 16) throw new Error('File backup rusak.');
  let parsed: unknown;
  try {
    const key = await deriveBackupKey(passphrase, salt);
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, ciphertext);
    parsed = JSON.parse(decoder.decode(plaintext));
  } catch { throw new Error('Frasa sandi salah atau file backup rusak.'); }
  return validatePayload(parsed, ownerId);
}

export async function restoreLocalBackup(contents: string, ownerId: string, passphrase: string): Promise<LocalBackupRestoreResult> {
  const backup = await decryptLocalBackup(contents, ownerId, passphrase);
  const emptyCounts = () => ({ events: 0, guests: 0, staff: 0, outbox: 0, auditLogs: 0, media: 0 });
  const added = emptyCounts();
  const skippedExisting = emptyCounts();
  let syncableOutbox = 0;
  let quarantinedOutbox = 0;

  try {
    await db.transaction('rw', [db.events, db.guests, db.staff, db.outbox, db.auditLogs, db.media], async () => {
      const existingEventRows = await db.events.toCollection().toArray();
      const existingEventById = new Map(existingEventRows.map((event) => [event.id, event]));
      const accountEvents = backup.data.events.filter((event) => event.ownerId === ownerId);
      if (accountEvents.some((event) => existingEventById.has(event.id) && existingEventById.get(event.id)?.ownerId !== ownerId)) {
        throw new Error('ID acara pada backup sudah dipakai akun lain. Tidak ada data yang diubah.');
      }
      const newEvents = accountEvents.filter((event) => !existingEventById.has(event.id));
      const allowedEventIds = new Set([
        ...existingEventRows.filter((event) => event.ownerId === ownerId).map((event) => event.id),
        ...accountEvents.map((event) => event.id),
      ]);
      if (newEvents.length) await db.events.bulkAdd(newEvents);
      added.events = newEvents.length;
      skippedExisting.events = accountEvents.length - newEvents.length;

      const existingGuestRows = await db.guests.toCollection().toArray();
      const existingGuestIds = new Set(existingGuestRows.map((guest) => guest.id));
      const existingGuestKeys = new Set(existingGuestRows.map((guest) => guest.idempotencyKey));
      const validGuests = backup.data.guests.filter((guest) => guest.ownerId === ownerId && allowedEventIds.has(guest.eventId));
      const newGuests = validGuests.filter((guest) => !existingGuestIds.has(guest.id) && !existingGuestKeys.has(guest.idempotencyKey));
      if (newGuests.length) await db.guests.bulkAdd(newGuests);
      added.guests = newGuests.length;
      skippedExisting.guests = validGuests.length - newGuests.length;
      const existingGuestByKey = new Map(existingGuestRows.map((guest) => [guest.idempotencyKey, guest]));
      const backupGuestById = new Map(backup.data.guests.map((guest) => [guest.id, guest]));

      const existingStaff = new Set(await db.staff.toCollection().primaryKeys() as string[]);
      const validStaff = backup.data.staff.filter((member) => allowedEventIds.has(member.eventId));
      const newStaff = validStaff.filter((member) => !existingStaff.has(member.id));
      if (newStaff.length) await db.staff.bulkAdd(newStaff);
      added.staff = newStaff.length;
      skippedExisting.staff = validStaff.length - newStaff.length;

      const existingOutboxRows = await db.outbox.where('ownerId').equals(ownerId).toArray();
      const existingOutboxIds = new Set(await db.outbox.toCollection().primaryKeys() as string[]);
      const existingOutboxKeys = new Set(existingOutboxRows.map((item) => item.payload.idempotencyKey));
      const validOutbox = backup.data.outbox.filter((item) => item.ownerId === ownerId);
      const restorableOutbox = validOutbox.filter((item) => {
        const existingGuest = existingGuestByKey.get(item.payload.idempotencyKey);
        const backupGuest = backupGuestById.get(item.payload.id);
        return item.status !== 'SYNCED' && item.payload.syncStatus !== 'SYNCED'
          && !existingOutboxIds.has(item.id)
          && !existingOutboxKeys.has(item.payload.idempotencyKey)
          && (!existingGuest || (existingGuest.ownerId === ownerId && existingGuest.syncStatus !== 'SYNCED'))
          && (!backupGuest || backupGuest.syncStatus !== 'SYNCED');
      });
      syncableOutbox = restorableOutbox.filter((item) => allowedEventIds.has(item.eventId)).length;
      quarantinedOutbox = restorableOutbox.length - syncableOutbox;
      const restoredAt = new Date().toISOString();
      const newOutbox = restorableOutbox.map((item) => ({
        ...item,
        restoredFromBackup: true,
        attempts: 0,
        nextAttemptAt: restoredAt,
        updatedAt: restoredAt,
      }));
      if (newOutbox.length) await db.outbox.bulkAdd(newOutbox);
      added.outbox = newOutbox.length;
      skippedExisting.outbox = validOutbox.length - newOutbox.length;

      const existingAudit = new Set(await db.auditLogs.toCollection().primaryKeys() as string[]);
      const validAudit = backup.data.auditLogs.filter((item) => item.ownerId === ownerId);
      const newAudit = validAudit.filter((item) => !existingAudit.has(item.id));
      if (newAudit.length) await db.auditLogs.bulkAdd(newAudit);
      added.auditLogs = newAudit.length;
      skippedExisting.auditLogs = validAudit.length - newAudit.length;

      const existingMedia = new Set(await db.media.toCollection().primaryKeys() as string[]);
      const validMedia: MediaItem[] = backup.data.media.filter((item) => item.ownerId === ownerId && allowedEventIds.has(item.eventId))
        .map((item) => ({
          id: item.id,
          ownerId: item.ownerId,
          eventId: item.eventId,
          ...(item.remotePath ? { remotePath: item.remotePath } : {}),
          blob: base64ToBlob(item.blob.base64, item.blob.type),
          createdAt: item.createdAt,
        }));
      const newMedia = validMedia.filter((item) => !existingMedia.has(item.id));
      if (newMedia.length) await db.media.bulkAdd(newMedia);
      added.media = newMedia.length;
      skippedExisting.media = validMedia.length - newMedia.length;
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'ConstraintError') {
      throw new Error('File backup memiliki ID atau kunci unik yang berbenturan. Pemulihan dibatalkan tanpa menimpa data.');
    }
    throw error;
  }

  return { added, skippedExisting, syncableOutbox, quarantinedOutbox };
}
