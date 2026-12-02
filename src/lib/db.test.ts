import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, prepareAccountSwitch, reconcileRemoteCache } from './db';
import { queueGuest } from './sync';
import type { AppUser, EventItem, GuestEntry, StaffMember } from '../types';

const memoryStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) || null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  };
};
vi.stubGlobal('localStorage', memoryStorage());
vi.stubGlobal('navigator', { onLine: true });

const owner: AppUser = { id: 'owner-a', name: 'Owner A', email: 'a@example.com', initials: 'OA', role: 'owner' };
const event = (id: string): EventItem => ({
  id, ownerId: owner.id, name: `Acara ${id}`, type: 'Lainnya', organizer: '', startsAt: '2026-12-01T10:00:00.000Z',
  location: '', description: '', publicSlug: `acara-${id}`, status: 'active', selfServiceEnabled: true,
  profiles: [], createdAt: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:00:00.000Z',
});
const staff = (eventId: string): StaffMember => ({
  id: `staff-${eventId}`, eventId, name: 'Petugas', email: 'staff@example.com', role: 'staff', status: 'active',
  canManageGuests: true, canExport: false, invitedAt: '2026-12-01T09:00:00.000Z',
});

beforeEach(async () => {
  await db.delete();
  await db.open();
  localStorage.clear();
});

describe('account-local data lifecycle', () => {
  it('clears a previous account without unsent work when the session changes', async () => {
    await db.events.put(event('event-a'));
    await db.guests.put({ ...await queueGuest({ eventId: 'event-a', guestName: 'Tamu Synced', attendeeCount: 1, inputMethod: 'staff' }, owner), syncStatus: 'SYNCED' });
    await db.outbox.toCollection().modify({ status: 'SYNCED' });

    expect(await prepareAccountSwitch(owner.id, 'owner-b')).toEqual({ cleared: true, preservedPending: 0 });
    expect(await db.events.count()).toBe(0);
    expect(await db.guests.count()).toBe(0);
    expect(await db.outbox.count()).toBe(0);
  });

  it('preserves and isolates a previous account queue with unsent work', async () => {
    const entry = await queueGuest({ eventId: 'event-a', guestName: 'Tamu Pending', attendeeCount: 1, inputMethod: 'staff' }, owner);
    await db.events.put(event('event-a'));

    expect(await prepareAccountSwitch(owner.id, 'owner-b')).toEqual({ cleared: false, preservedPending: 1 });
    expect(await db.guests.get(entry.id)).toBeDefined();
    expect(await db.outbox.count()).toBe(1);
    expect(await db.events.where('ownerId').equals('owner-b').count()).toBe(0);
  });

  it('removes revoked event views but retains only their unsent outbox payload for recovery', async () => {
    const staleEvent = event('event-stale');
    const activeEvent = event('event-active');
    const pending = await queueGuest({ eventId: staleEvent.id, guestName: 'Tamu Pending', attendeeCount: 2, inputMethod: 'staff' }, owner);
    const activeGuest = await queueGuest({ eventId: activeEvent.id, guestName: 'Tamu Active', attendeeCount: 1, inputMethod: 'staff' }, owner);
    await db.guests.update(activeGuest.id, { syncStatus: 'SYNCED' });
    await db.outbox.where('eventId').equals(activeEvent.id).modify({ status: 'SYNCED' });
    await db.events.bulkPut([staleEvent, activeEvent]);
    await db.staff.bulkPut([staff(staleEvent.id), staff(activeEvent.id)]);
    await db.media.put({ id: 'media-stale', ownerId: owner.id, eventId: staleEvent.id, blob: new Blob(['photo']), createdAt: new Date().toISOString() });
    const remoteActive: GuestEntry = { ...activeGuest, syncStatus: 'SYNCED' };

    const result = await reconcileRemoteCache(owner.id, [activeEvent], [remoteActive], [staff(activeEvent.id)], true);
    expect(result).toEqual({ removedEvents: 1, quarantinedItems: 1 });
    expect(await db.events.get(staleEvent.id)).toBeUndefined();
    expect(await db.guests.get(pending.id)).toBeUndefined();
    expect(await db.staff.get(staff(staleEvent.id).id)).toBeUndefined();
    expect(await db.media.get('media-stale')).toBeUndefined();
    expect((await db.outbox.toArray()).filter((item) => item.eventId === staleEvent.id)).toHaveLength(1);
    expect(await db.events.get(activeEvent.id)).toBeDefined();
    expect(await db.guests.get(activeGuest.id)).toBeDefined();
  });

  it('removes deleted synced rows only from a complete snapshot and retains pending inserts', async () => {
    const currentEvent = event('event-a');
    const synced = await queueGuest({ eventId: currentEvent.id, guestName: 'Tamu Terhapus Remote', attendeeCount: 1, inputMethod: 'staff' }, owner);
    const pending = await queueGuest({ eventId: currentEvent.id, guestName: 'Tamu Belum Terkirim', attendeeCount: 1, inputMethod: 'staff' }, owner);
    await db.guests.update(synced.id, { syncStatus: 'SYNCED' });
    await db.events.put(currentEvent);

    await reconcileRemoteCache(owner.id, [currentEvent], [], [staff(currentEvent.id)], false);
    expect(await db.guests.get(synced.id)).toBeDefined();

    await reconcileRemoteCache(owner.id, [currentEvent], [], [staff(currentEvent.id)], true);
    expect(await db.guests.get(synced.id)).toBeUndefined();
    expect(await db.guests.get(pending.id)).toBeDefined();
  });
});
