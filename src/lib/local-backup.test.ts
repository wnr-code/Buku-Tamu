import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { createEncryptedLocalBackup, decryptLocalBackup, restoreLocalBackup } from './local-backup';
import type { AppUser, AuditLog, EventItem, GuestEntry, OutboxItem, StaffMember } from '../types';

const owner: AppUser = { id: '10000000-0000-4000-8000-000000000001', name: 'Pemilik', email: 'owner@example.com', initials: 'P', role: 'owner' };
const event: EventItem = {
  id: '20000000-0000-4000-8000-000000000002', ownerId: owner.id, name: 'Pernikahan', type: 'Pernikahan',
  organizer: 'Pemilik', startsAt: '2026-12-01T10:00:00.000Z', location: 'Tasikmalaya', description: '',
  publicSlug: 'pernikahan-pemilik', status: 'active', selfServiceEnabled: true, profiles: [],
  createdAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z',
};
const guest: GuestEntry = {
  id: '30000000-0000-4000-8000-000000000003', eventId: event.id, ownerId: owner.id,
  idempotencyKey: '40000000-0000-4000-8000-000000000004', guestName: 'Tamu Rahasia', origin: 'Tasikmalaya',
  attendeeCount: 2, whatsapp: '+62812345678', wishes: 'Semoga bahagia', inputMethod: 'staff',
  arrivedAt: '2026-12-01T10:30:00.000Z', createdAt: '2026-12-01T10:30:00.000Z', syncStatus: 'PENDING',
};
const staff: StaffMember = {
  id: '50000000-0000-4000-8000-000000000005', eventId: event.id, name: 'Petugas', email: 'staff@example.com',
  role: 'staff', status: 'active', canManageGuests: true, canExport: false, invitedAt: '2026-12-01T09:00:00.000Z',
};
const outbox: OutboxItem = {
  id: '60000000-0000-4000-8000-000000000006', ownerId: owner.id, eventId: event.id,
  deviceId: '70000000-0000-4000-8000-000000000007', operation: 'guest.insert', payload: guest,
  status: 'PENDING', attempts: 0, nextAttemptAt: '2026-12-01T10:30:00.000Z',
  lastError: 'internal detail omitted from backup', createdAt: '2026-12-01T10:30:00.000Z', updatedAt: '2026-12-01T10:30:00.000Z',
};
const audit: AuditLog = {
  id: '80000000-0000-4000-8000-000000000008', ownerId: owner.id, eventId: event.id,
  actorId: owner.id, actorName: 'Pemilik', action: 'guest.created', entityType: 'guest', entityId: guest.id,
  summary: 'Tamu dicatat', createdAt: '2026-12-01T10:30:00.000Z',
};

vi.stubGlobal('localStorage', {
  getItem: () => null, setItem: () => undefined, removeItem: () => undefined, clear: () => undefined,
});

beforeEach(async () => {
  await db.delete();
  await db.open();
});

async function populateLocalData() {
  await db.events.put(event);
  await db.guests.put(guest);
  await db.staff.put(staff);
  await db.outbox.put(outbox);
  await db.auditLogs.put(audit);
  await db.media.put({
    id: '90000000-0000-4000-8000-000000000009', ownerId: owner.id, eventId: event.id,
    blob: new Blob(['private photo'], { type: 'image/jpeg' }), createdAt: '2026-12-01T09:00:00.000Z',
  });
  await db.meta.put({ key: `entitlement:${owner.id}`, value: 'must not be exported' });
}

const passphrase = 'Kunci cadangan BukuTamu 2026';

 describe('encrypted local backup', () => {
  it('encrypts account data and excludes auth/entitlement cache and sync error text', async () => {
    await populateLocalData();
    const backup = await createEncryptedLocalBackup(owner.id, passphrase, new Date('2026-12-04T00:00:00.000Z'));
    expect(backup.filename).toBe('bukutamu-backup-2026-12-04.json');
    expect(backup.recordCounts).toMatchObject({ events: 1, guests: 1, staff: 1, outbox: 1, auditLogs: 1, media: 1 });
    expect(backup.contents).not.toContain('Tamu Rahasia');
    expect(backup.contents).not.toContain('+62812345678');
    expect(backup.contents).not.toContain('must not be exported');
    expect(backup.contents).not.toContain('internal detail omitted');

    const restored = await decryptLocalBackup(backup.contents, owner.id, passphrase);
    expect(restored.data.guests[0].guestName).toBe('Tamu Rahasia');
    expect(restored.data.media[0].blob.type).toBe('image/jpeg');
  });

  it('rejects a wrong passphrase and a different account without changing local data', async () => {
    await populateLocalData();
    const backup = await createEncryptedLocalBackup(owner.id, passphrase);
    await expect(decryptLocalBackup(backup.contents, owner.id, 'wrong passphrase 2026'))
      .rejects.toThrow('Frasa sandi salah atau file backup rusak.');
    await expect(decryptLocalBackup(backup.contents, 'another-owner', passphrase))
      .rejects.toThrow('Backup ini bukan milik akun atau versi aplikasi yang sedang dipulihkan.');
    expect(await db.guests.count()).toBe(1);
  });

  it('restores missing rows atomically, preserves local conflicts, and does not auto-sync', async () => {
    await populateLocalData();
    const backup = await createEncryptedLocalBackup(owner.id, passphrase);
    await db.delete();
    await db.open();
    await db.events.put({ ...event, name: 'Nama lokal yang harus dipertahankan' });

    const result = await restoreLocalBackup(backup.contents, owner.id, passphrase);
    expect(result.added).toMatchObject({ events: 0, guests: 1, staff: 1, outbox: 1, auditLogs: 1, media: 1 });
    expect(result.skippedExisting.events).toBe(1);
    expect((await db.events.get(event.id))?.name).toBe('Nama lokal yang harus dipertahankan');
    expect((await db.guests.get(guest.id))?.guestName).toBe('Tamu Rahasia');
    expect((await db.outbox.get(outbox.id))?.status).toBe('PENDING');
    expect((await db.outbox.get(outbox.id))?.restoredFromBackup).toBe(true);
    expect(result.syncableOutbox).toBe(1);
    expect(await db.media.count()).toBe(1);
  });

  it('preserves quarantined outbox payloads that no longer have a cached event or guest row', async () => {
    await populateLocalData();
    const quarantined: OutboxItem = {
      ...outbox,
      id: '61000000-0000-4000-8000-000000000010',
      eventId: 'revoked-event',
      deviceId: '70000000-0000-4000-8000-000000000010',
      status: 'FAILED',
      payload: {
        ...guest,
        id: '31000000-0000-4000-8000-000000000010',
        eventId: 'revoked-event',
        idempotencyKey: '41000000-0000-4000-8000-000000000010',
        guestName: 'Tamu dalam antrean pemulihan',
        syncStatus: 'FAILED',
      },
    };
    await db.outbox.put(quarantined);
    const backup = await createEncryptedLocalBackup(owner.id, passphrase);
    expect(backup.recordCounts.outbox).toBe(2);
    expect((await decryptLocalBackup(backup.contents, owner.id, passphrase)).data.outbox).toHaveLength(2);

    await db.delete();
    await db.open();
    const result = await restoreLocalBackup(backup.contents, owner.id, passphrase);
    expect(result.added.outbox).toBe(2);
    expect(result.syncableOutbox).toBe(1);
    expect(result.quarantinedOutbox).toBe(1);
    expect(await db.events.get('revoked-event')).toBeUndefined();
    expect(await db.guests.get(quarantined.payload.id)).toBeUndefined();
    expect(await db.outbox.get(quarantined.id)).toMatchObject({
      eventId: 'revoked-event', status: 'FAILED', restoredFromBackup: true, deviceId: quarantined.deviceId,
    });
  });

  it('does not restore a duplicate guest idempotency key or resurrect its pending outbox', async () => {
    await populateLocalData();
    const backup = await createEncryptedLocalBackup(owner.id, passphrase);
    await db.delete();
    await db.open();
    await db.events.put(event);
    await db.guests.put({ ...guest, id: '31000000-0000-4000-8000-000000000010', guestName: 'Catatan lokal terbaru', syncStatus: 'SYNCED' });

    const result = await restoreLocalBackup(backup.contents, owner.id, passphrase);
    expect(result.added.guests).toBe(0);
    expect(result.skippedExisting.guests).toBe(1);
    expect(result.added.outbox).toBe(0);
    expect(result.skippedExisting.outbox).toBe(1);
    expect((await db.guests.toCollection().first())?.guestName).toBe('Catatan lokal terbaru');
    expect(await db.outbox.count()).toBe(0);
  });

  it('rejects an event ID already owned by another local account atomically', async () => {
    await populateLocalData();
    const backup = await createEncryptedLocalBackup(owner.id, passphrase);
    await db.delete();
    await db.open();
    await db.events.put({ ...event, ownerId: 'another-owner' });

    await expect(restoreLocalBackup(backup.contents, owner.id, passphrase))
      .rejects.toThrow('ID acara pada backup sudah dipakai akun lain. Tidak ada data yang diubah.');
    expect(await db.events.count()).toBe(1);
    expect(await db.guests.count()).toBe(0);
    expect(await db.staff.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });

  it('requires a strong enough passphrase and rejects corrupted envelopes', async () => {
    await populateLocalData();
    await expect(createEncryptedLocalBackup(owner.id, 'short')).rejects.toThrow('Gunakan frasa sandi backup');
    await expect(decryptLocalBackup('{bad', owner.id, passphrase)).rejects.toThrow('File backup bukan JSON yang valid.');
  });
});
