import { db, getDeviceId } from './db';
import { claimGuestQuotaReservation, restoreGuestQuotaClaim } from './guest-quota';
import { persistNativeGuestQueue } from './native-sqlite';
import { validateGuestDraft } from './validation';
import type { AppUser, GuestDraft, GuestEntry, OutboxItem, SyncStatus } from '../types';

export const MAX_SYNC_ATTEMPTS = 8;

export function getBackoffMs(attempts: number): number {
  const safeAttempts = Math.max(1, Math.min(31, attempts));
  return Math.min(15 * 60 * 1000, 1000 * 2 ** (safeAttempts - 1));
}

export async function queueGuest(
  draft: GuestDraft, user: AppUser, ownerId = user.id,
  options: { reserveQuota?: boolean; online?: boolean } = {},
): Promise<GuestEntry> {
  const result = validateGuestDraft(draft);
  if (!result.valid || !result.value) {
    throw new Error(Object.values(result.errors)[0] || 'Data tamu belum valid.');
  }
  const value = result.value;
  const now = new Date().toISOString();
  // The public Worker binds the row id and idempotency key to prevent cross-entry replay.
  const id = value.inputMethod === 'self' && value.idempotencyKey ? value.idempotencyKey : crypto.randomUUID();
  const idempotencyKey = value.idempotencyKey || id;
  const deviceId = getDeviceId();
  const entry: GuestEntry = {
    id,
    eventId: value.eventId,
    ownerId,
    idempotencyKey,
    guestName: value.guestName,
    origin: value.origin || '',
    visitPurpose: value.visitPurpose,
    attendeeCount: value.attendeeCount,
    whatsapp: value.whatsapp,
    wishes: value.wishes,
    staffNotes: value.staffNotes,
    inputMethod: value.inputMethod,
    createdBy: value.inputMethod === 'staff' ? user.id : undefined,
    createdByName: value.inputMethod === 'staff' ? user.name : 'Input mandiri',
    arrivedAt: now,
    createdAt: now,
    syncStatus: 'PENDING',
  };
  const outbox: OutboxItem = {
    id: crypto.randomUUID(),
    ownerId,
    eventId: value.eventId,
    deviceId,
    operation: 'guest.insert',
    payload: entry,
    status: 'PENDING',
    attempts: 0,
    nextAttemptAt: now,
    createdAt: now,
    updatedAt: now,
  };

  await db.transaction('rw', [db.guests, db.outbox], async () => {
    const duplicate = await db.guests.where('idempotencyKey').equals(idempotencyKey).first();
    if (duplicate) throw new Error('Pengiriman ini sudah tercatat. Duplikasi dicegah dengan ID transaksi yang sama.');
    await db.guests.add(entry);
    await db.outbox.add(outbox);
  });
  await persistNativeGuestQueue(entry, outbox);
  if (options.reserveQuota && value.inputMethod === 'staff') {
    let claim: Awaited<ReturnType<typeof claimGuestQuotaReservation>> | undefined;
    try {
      claim = await claimGuestQuotaReservation(ownerId, value.eventId, value.attendeeCount, options.online ?? navigator.onLine);
      if (claim.reservationId) {
        const updatedEntry = { ...entry, quotaReservationId: claim.reservationId };
        const updatedOutbox = { ...outbox, payload: updatedEntry, updatedAt: new Date().toISOString() };
        try {
          await db.transaction('rw', [db.guests, db.outbox], async () => {
            await db.guests.update(entry.id, { quotaReservationId: claim!.reservationId });
            await db.outbox.update(outbox.id, { payload: updatedEntry, updatedAt: updatedOutbox.updatedAt });
          });
          Object.assign(entry, updatedEntry);
          Object.assign(outbox, updatedOutbox);
          try { await persistNativeGuestQueue(entry, outbox); } catch { /* Dexie remains the durable queue; mirror retries during sync. */ }
        } catch {
          await restoreGuestQuotaClaim(ownerId, value.eventId, deviceId, claim.reservationId, value.attendeeCount).catch(() => undefined);
        }
      }
    } catch {
      // The local guest and outbox already exist. Reservation errors must never discard a capture.
    }
  }
  return entry;
}

export interface SyncResult {
  synced: number;
  failed: number;
  remaining: number;
  skippedOffline: boolean;
  quotaBlocked: number;
}

export async function updateGuestSync(id: string, status: SyncStatus, lastSyncError?: string): Promise<void> {
  await db.guests.update(id, { syncStatus: status, lastSyncError });
}

async function mirrorQueueState(outboxId: string, guestId: string): Promise<void> {
  const [entry, outbox] = await Promise.all([db.guests.get(guestId), db.outbox.get(outboxId)]);
  if (entry && outbox) await persistNativeGuestQueue(entry, outbox);
}

/** Push only this account/device's due items. Local rows survive until a server acknowledgement. */
export async function syncPending(
  ownerId: string,
  push: (item: OutboxItem) => Promise<void>,
  online = navigator.onLine,
  force = false,
): Promise<SyncResult> {
  const all = await db.outbox.where('[ownerId+status]').anyOf([
    [ownerId, 'PENDING'], [ownerId, 'FAILED'],
  ]).toArray();
  const deviceId = getDeviceId();
  const now = Date.now();
  const due = all
    .filter((item) => (item.deviceId === deviceId || item.restoredFromBackup === true)
      && (force || new Date(item.nextAttemptAt).getTime() <= now)
      && (force || item.attempts < MAX_SYNC_ATTEMPTS))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (online === false) return { synced: 0, failed: 0, remaining: all.length, skippedOffline: true, quotaBlocked: 0 };

  let synced = 0;
  let failed = 0;
  let quotaBlocked = 0;
  for (const item of due) {
    try {
      await push(item);
      await db.transaction('rw', [db.outbox, db.guests], async () => {
        await db.outbox.update(item.id, { status: 'SYNCED', updatedAt: new Date().toISOString(), lastError: undefined });
        await updateGuestSync(item.payload.id, 'SYNCED');
      });
      await mirrorQueueState(item.id, item.payload.id);
      synced += 1;
    } catch (error) {
      const isQuotaBlocked = error instanceof Error && error.name === 'QuotaLimitError';
      if (isQuotaBlocked) quotaBlocked += 1;
      const attempts = isQuotaBlocked ? 0 : item.attempts + 1;
      const message = error instanceof Error ? error.message : 'Sinkronisasi gagal.';
      const retryDelay = isQuotaBlocked ? 15 * 60 * 1000 : getBackoffMs(attempts);
      await db.transaction('rw', [db.outbox, db.guests], async () => {
        await db.outbox.update(item.id, {
          status: 'FAILED', attempts, lastError: message,
          nextAttemptAt: new Date(Date.now() + retryDelay).toISOString(),
          updatedAt: new Date().toISOString(),
        });
        await updateGuestSync(item.payload.id, 'FAILED', message);
      });
      await mirrorQueueState(item.id, item.payload.id);
      failed += 1;
    }
  }
  const remaining = await db.outbox.where('[ownerId+status]').anyOf([
    [ownerId, 'PENDING'], [ownerId, 'FAILED'],
  ]).and((item) => item.deviceId === deviceId).count();
  return { synced, failed, remaining, skippedOffline: false, quotaBlocked };
}
