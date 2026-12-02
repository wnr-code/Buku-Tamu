import Dexie, { type Table } from 'dexie';
import type { AuditLog, EventItem, GuestEntry, OutboxItem, StaffMember } from '../types';

export interface MediaItem {
  id: string;
  ownerId: string;
  eventId: string;
  /** Last confirmed R2 path; prevents a stale local Blob masking a newer remote object. */
  remotePath?: string;
  blob: Blob;
  createdAt: string;
}

export interface MetaItem {
  key: string;
  value: string;
}

export class BukuTamuDatabase extends Dexie {
  events!: Table<EventItem, string>;
  guests!: Table<GuestEntry, string>;
  staff!: Table<StaffMember, string>;
  outbox!: Table<OutboxItem, string>;
  auditLogs!: Table<AuditLog, string>;
  media!: Table<MediaItem, string>;
  meta!: Table<MetaItem, string>;

  constructor() {
    super('buku-tamu-local-v1');
    this.version(1).stores({
      events: '&id, ownerId, &publicSlug, status, startsAt, [ownerId+status]',
      guests: '&id, eventId, ownerId, &idempotencyKey, arrivedAt, syncStatus, [eventId+arrivedAt]',
      staff: '&id, eventId, userId, email, status',
      outbox: '&id, ownerId, eventId, deviceId, status, nextAttemptAt, [ownerId+status]',
      auditLogs: '&id, ownerId, eventId, actorId, createdAt',
      media: '&id, ownerId, eventId',
      meta: '&key',
    });
  }
}

export const db = new BukuTamuDatabase();

const DEVICE_KEY = 'bukutamu.device-id';

export function getDeviceId(): string {
  const existing = localStorage.getItem(DEVICE_KEY);
  if (existing) return existing;
  const id = crypto.randomUUID();
  localStorage.setItem(DEVICE_KEY, id);
  return id;
}

/** Remove every scoped cache and queue on account switch, never just the visible rows. */
export async function clearAccountLocalData(ownerId: string): Promise<void> {
  await db.transaction('rw', [db.events, db.guests, db.staff, db.outbox, db.auditLogs, db.media], async () => {
    const eventIds = await db.events.where('ownerId').equals(ownerId).primaryKeys();
    await Promise.all([
      db.events.where('ownerId').equals(ownerId).delete(),
      db.guests.where('ownerId').equals(ownerId).delete(),
      db.outbox.where('ownerId').equals(ownerId).delete(),
      db.auditLogs.where('ownerId').equals(ownerId).delete(),
    ]);
    await Promise.all(eventIds.flatMap((eventId) => [
      db.staff.where('eventId').equals(eventId).delete(),
      db.media.where('eventId').equals(eventId).delete(),
    ]));
  });
}

export interface AccountSwitchResult {
  cleared: boolean;
  preservedPending: number;
}

/** Never destroy the previous account's only unsent copy during an external session switch. */
export async function prepareAccountSwitch(previousOwnerId: string, nextOwnerId: string): Promise<AccountSwitchResult> {
  if (previousOwnerId === nextOwnerId) return { cleared: false, preservedPending: 0 };
  const preservedPending = await db.outbox.where('ownerId').equals(previousOwnerId)
    .and((item) => item.status !== 'SYNCED').count();
  if (preservedPending > 0) return { cleared: false, preservedPending };
  await clearAccountLocalData(previousOwnerId);
  return { cleared: true, preservedPending: 0 };
}

export interface CacheReconciliationResult {
  removedEvents: number;
  quarantinedItems: number;
}

/**
 * Reconcile an authoritative online response with the scoped offline cache.
 * Revoked/deleted events disappear from normal views. Unsent outbox payloads are
 * retained for recovery, but their guest rows are not left visible as accessible data.
 */
export async function reconcileRemoteCache(
  ownerId: string,
  remoteEvents: EventItem[],
  remoteGuests: GuestEntry[],
  remoteStaff: StaffMember[],
  completeGuestSnapshot: boolean,
): Promise<CacheReconciliationResult> {
  return db.transaction('rw', [db.events, db.guests, db.staff, db.outbox, db.media], async () => {
    const cachedEvents = await db.events.where('ownerId').equals(ownerId).toArray();
    const authorizedIds = new Set(remoteEvents.map((event) => event.id));
    const revokedIds = cachedEvents.map((event) => event.id).filter((id) => !authorizedIds.has(id));
    let quarantinedItems = 0;

    for (const eventId of revokedIds) {
      quarantinedItems += await db.outbox.where('[ownerId+status]').anyOf([
        [ownerId, 'PENDING'], [ownerId, 'FAILED'],
      ]).and((item) => item.eventId === eventId).count();
      await Promise.all([
        db.events.delete(eventId),
        db.guests.where('eventId').equals(eventId).delete(),
        db.staff.where('eventId').equals(eventId).delete(),
        db.media.where('eventId').equals(eventId).delete(),
        db.outbox.where('eventId').equals(eventId).and((item) => item.status === 'SYNCED').delete(),
      ]);
    }

    if (authorizedIds.size) {
      await db.staff.where('eventId').anyOf([...authorizedIds]).delete();
    }
    if (completeGuestSnapshot) {
      const remoteGuestIds = new Set(remoteGuests.map((guest) => guest.id));
      const staleSyncedIds = (await db.guests.where('ownerId').equals(ownerId).toArray())
        .filter((guest) => authorizedIds.has(guest.eventId) && guest.syncStatus === 'SYNCED' && !remoteGuestIds.has(guest.id))
        .map((guest) => guest.id);
      if (staleSyncedIds.length) await db.guests.bulkDelete(staleSyncedIds);
    }
    await db.events.bulkPut(remoteEvents);
    await db.guests.bulkPut(remoteGuests);
    await db.staff.bulkPut(remoteStaff);
    return { removedEvents: revokedIds.length, quarantinedItems };
  });
}

/** Public forms have no owner account; their unsent queue is removed per event instead. */
export async function clearPublicEventData(eventId: string): Promise<void> {
  await db.transaction('rw', [db.guests, db.outbox], async () => {
    await db.outbox.where('eventId').equals(eventId).delete();
    await db.guests.where('eventId').equals(eventId).delete();
  });
}
