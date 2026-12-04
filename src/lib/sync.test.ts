import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, getDeviceId } from './db';
import { getBackoffMs, queueGuest, syncPending } from './sync';
import type { AppUser, GuestDraft, OutboxItem } from '../types';

const memoryStorage = () => {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) || null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); }, clear: () => values.clear() };
};
vi.stubGlobal('localStorage', memoryStorage());
vi.stubGlobal('navigator', { onLine: true });

const user: AppUser = { id: 'owner-a', name: 'Owner A', email: 'a@example.com', initials: 'OA', role: 'owner' };
const draft = (): GuestDraft => ({ eventId: 'event-a', guestName: 'Keluarga A', attendeeCount: 2, inputMethod: 'staff' });

beforeEach(async () => {
  await db.delete();
  await db.open();
  localStorage.clear();
});

describe('offline outbox', () => {
  it('persists a local row and queue before any server acknowledgement', async () => {
    const entry = await queueGuest(draft(), user);
    expect(entry.syncStatus).toBe('PENDING');
    expect(await db.guests.get(entry.id)).toBeDefined();
    const queued = await db.outbox.toArray();
    expect(queued).toHaveLength(1);
    expect(queued[0].deviceId).toBeTruthy();
    expect(queued[0].payload.idempotencyKey).toBe(entry.idempotencyKey);
  });

  it('attaches a previously server-issued device quota reservation to offline guest rows', async () => {
    const deviceId = getDeviceId();
    const reservationId = crypto.randomUUID();
    const stateKey = `guest-quota-reservations:${user.id}:event-a:${deviceId}`;
    await db.meta.put({ key: stateKey, value: JSON.stringify({
      deviceId, reservations: [{ reservationId, reservedUnits: 10, remainingUnits: 10 }],
    }) });
    const entry = await queueGuest(draft(), user, user.id, { reserveQuota: true, online: false });
    expect(entry.quotaReservationId).toBe(reservationId);
    expect((await db.outbox.toArray())[0].payload.quotaReservationId).toBe(reservationId);
    expect(JSON.parse((await db.meta.get(stateKey))!.value).reservations[0].remainingUnits).toBe(8);
  });

  it('still records local rows when an offline quota allocation is unavailable', async () => {
    const entry = await queueGuest(draft(), user, user.id, { reserveQuota: true, online: false });
    expect(entry.quotaReservationId).toBeUndefined();
    expect(await db.guests.get(entry.id)).toBeDefined();
    expect((await db.outbox.toArray())[0].payload.id).toBe(entry.id);
  });

  it('uses the public idempotency key as the row id required by the Worker', async () => {
    const key = crypto.randomUUID();
    const entry = await queueGuest({ ...draft(), inputMethod: 'self', visitPurpose: 'Surat & administrasi', idempotencyKey: key }, user, `public:${key}`);
    const queued = (await db.outbox.toArray())[0];
    expect(entry.id).toBe(key);
    expect(entry.idempotencyKey).toBe(key);
    expect(queued.payload.id).toBe(queued.payload.idempotencyKey);
    expect(queued.payload.visitPurpose).toBe('Surat & administrasi');
  });

  it('rejects an accidental retry with the same idempotency key', async () => {
    const value = { ...draft(), idempotencyKey: crypto.randomUUID() };
    await queueGuest(value, user);
    await expect(queueGuest(value, user)).rejects.toThrow('Duplikasi');
    expect(await db.guests.count()).toBe(1);
  });

  it('marks synced only after push resolves', async () => {
    const entry = await queueGuest(draft(), user);
    const result = await syncPending(user.id, async () => Promise.resolve());
    expect(result.synced).toBe(1);
    expect((await db.guests.get(entry.id))?.syncStatus).toBe('SYNCED');
    expect((await db.outbox.toArray())[0].status).toBe('SYNCED');
  });

  it('retries a user-restored outbox row from another device without rewriting its quota device ID', async () => {
    const entry = await queueGuest(draft(), user);
    const original = (await db.outbox.toArray())[0];
    await db.outbox.update(original.id, { deviceId: '80000000-0000-4000-8000-000000000008', restoredFromBackup: true });
    const pushed: OutboxItem[] = [];

    const result = await syncPending(user.id, async (item) => { pushed.push(item); });
    expect(result.synced).toBe(1);
    expect(pushed).toHaveLength(1);
    expect(pushed[0].deviceId).toBe('80000000-0000-4000-8000-000000000008');
    expect((await db.outbox.get(original.id))?.status).toBe('SYNCED');
    expect((await db.guests.get(entry.id))?.syncStatus).toBe('SYNCED');
  });

  it('retains local data, records failure and backs off after rejection', async () => {
    const entry = await queueGuest(draft(), user);
    const result = await syncPending(user.id, async () => { throw new Error('Server unavailable'); });
    expect(result.failed).toBe(1);
    const queued = (await db.outbox.toArray())[0];
    expect(queued.status).toBe('FAILED');
    expect(queued.attempts).toBe(1);
    expect(new Date(queued.nextAttemptAt).getTime()).toBeGreaterThan(Date.now());
    expect((await db.guests.get(entry.id))?.syncStatus).toBe('FAILED');
    expect(await db.guests.get(entry.id)).toBeDefined();
  });

  it('keeps quota-blocked rows retryable and supports an immediate manual retry after a license change', async () => {
    const entry = await queueGuest(draft(), user);
    const quotaError = new Error('Kuota tamu habis.');
    quotaError.name = 'QuotaLimitError';
    const failed = await syncPending(user.id, async () => { throw quotaError; });
    expect(failed.failed).toBe(1);
    expect(failed.quotaBlocked).toBe(1);
    const queued = (await db.outbox.toArray())[0];
    expect(queued.status).toBe('FAILED');
    expect(queued.attempts).toBe(0);
    expect(new Date(queued.nextAttemptAt).getTime()).toBeGreaterThan(Date.now());
    expect(await db.guests.get(entry.id)).toBeDefined();
    const stillBlocked = await syncPending(user.id, async () => { throw quotaError; }, true, true);
    expect(stillBlocked.quotaBlocked).toBe(1);
    expect(await db.outbox.get(queued.id)).toMatchObject({ status: 'FAILED', attempts: 0 });
    expect(await db.guests.get(entry.id)).toBeDefined();
    const retried = await syncPending(user.id, async () => undefined, true, true);
    expect(retried.synced).toBe(1);
    expect((await db.outbox.get(queued.id))?.status).toBe('SYNCED');
  });

  it('allows manual sync to recover outbox rows that exhausted automatic retries', async () => {
    const entry = await queueGuest(draft(), user);
    await db.outbox.where('eventId').equals(entry.eventId).modify({
      status: 'FAILED', attempts: 8, nextAttemptAt: new Date(Date.now() + 60_000).toISOString(),
    });
    const retried = await syncPending(user.id, async () => undefined, true, true);
    expect(retried.synced).toBe(1);
    expect((await db.outbox.toArray())[0].status).toBe('SYNCED');
  });

  it('does not send while offline', async () => {
    await queueGuest(draft(), user);
    const push = vi.fn<(item: OutboxItem) => Promise<void>>();
    const result = await syncPending(user.id, push, false);
    expect(result.skippedOffline).toBe(true);
    expect(push).not.toHaveBeenCalled();
  });

  it('never pushes another account queue', async () => {
    await queueGuest(draft(), user);
    await queueGuest(draft(), { ...user, id: 'owner-b' });
    const pushed: string[] = [];
    await syncPending('owner-b', async (item) => { pushed.push(item.ownerId); });
    expect(pushed).toEqual(['owner-b']);
    expect((await db.outbox.toArray()).filter((item) => item.status === 'SYNCED')).toHaveLength(1);
  });
});

describe('getBackoffMs', () => {
  it('uses exponential backoff with a ceiling', () => {
    expect(getBackoffMs(1)).toBe(1000);
    expect(getBackoffMs(2)).toBe(2000);
    expect(getBackoffMs(20)).toBe(15 * 60 * 1000);
  });
});
