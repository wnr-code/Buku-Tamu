import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { collectSyncedOutbox, createOutboxRecoveryFile, discardQuarantinedOutbox, listQuarantinedOutbox, SYNCED_OUTBOX_RETENTION_MS } from './offline-recovery';
import type { OutboxItem, SyncStatus } from '../types';

const storage = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) || null,
  setItem: (key: string, value: string) => { storage.set(key, value); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => storage.clear(),
});

const ownerId = 'owner-a';
const deviceId = 'device-a';
function item(id: string, eventId: string, status: SyncStatus = 'PENDING', overrides: Partial<OutboxItem> = {}): OutboxItem {
  const now = '2026-12-01T10:00:00.000Z';
  return {
    id, ownerId, eventId, deviceId, operation: 'guest.insert', status,
    payload: {
      id: `guest-${id}`, eventId, ownerId, idempotencyKey: `guest-${id}`,
      guestName: `Tamu ${id}`, origin: '', attendeeCount: 1, inputMethod: 'staff',
      arrivedAt: now, createdAt: now, syncStatus: status,
    },
    attempts: 0, nextAttemptAt: now, createdAt: now, updatedAt: now,
    ...overrides,
  };
}

beforeEach(async () => {
  await db.delete();
  await db.open();
  storage.clear();
  storage.set('bukutamu.device-id', deviceId);
});

describe('quarantined outbox recovery', () => {
  it('lists only unsent rows for this account/device whose event is no longer accessible', async () => {
    await db.outbox.bulkPut([
      item('quarantined', 'revoked-event'),
      item('failed', 'revoked-event', 'FAILED'),
      item('accessible', 'active-event'),
      item('synced', 'revoked-event', 'SYNCED'),
      item('other-device', 'revoked-event', 'PENDING', { deviceId: 'device-b' }),
      item('restored-other-device', 'revoked-event', 'PENDING', { deviceId: 'device-b', restoredFromBackup: true }),
      item('other-owner', 'revoked-event', 'PENDING', { ownerId: 'owner-b' }),
    ]);

    const rows = await listQuarantinedOutbox(ownerId, ['active-event']);
    expect(rows.map((row) => row.id).sort()).toEqual(['failed', 'quarantined', 'restored-other-device']);
  });

  it('creates an explicit JSON recovery file without changing the queue', async () => {
    const rows = [item('one', 'revoked-event')];
    const file = createOutboxRecoveryFile(rows, new Date('2026-12-02T01:02:03.000Z'));
    const parsed = JSON.parse(file.contents);
    expect(file.filename).toBe('bukutamu-pemulihan-2026-12-02.json');
    expect(parsed).toMatchObject({ format: 'bukutamu.outbox-recovery', version: 1, itemCount: 1, exportedAt: '2026-12-02T01:02:03.000Z' });
    expect(parsed.items[0].payload.guestName).toBe('Tamu one');
    expect(await db.outbox.count()).toBe(0);
    expect(() => createOutboxRecoveryFile([])).toThrow('Tidak ada antrean');
  });

  it('deletes only approved rows and fails closed if access changes before confirmation', async () => {
    await db.outbox.bulkPut([item('one', 'revoked-event'), item('two', 'revoked-event')]);
    await expect(discardQuarantinedOutbox(ownerId, ['one'], ['active-event'])).resolves.toBe(1);
    expect(await db.outbox.get('one')).toBeUndefined();
    expect(await db.outbox.get('two')).toBeDefined();

    await expect(discardQuarantinedOutbox(ownerId, ['two'], ['revoked-event'])).rejects.toThrow('tidak ada data yang dihapus');
    expect(await db.outbox.get('two')).toBeDefined();
  });

  it('allows deletion of a user-restored quarantine row from its original device ID', async () => {
    await db.outbox.put(item('restored', 'revoked-event', 'PENDING', { deviceId: 'device-b', restoredFromBackup: true }));
    await expect(listQuarantinedOutbox(ownerId, [])).resolves.toHaveLength(1);
    await expect(discardQuarantinedOutbox(ownerId, ['restored'], [])).resolves.toBe(1);
    expect(await db.outbox.get('restored')).toBeUndefined();
  });
});

describe('synchronized outbox retention', () => {
  it('collects only old confirmed envelopes and preserves guest records and unsent work', async () => {
    const now = new Date('2026-12-08T10:00:00.000Z');
    const old = new Date(now.getTime() - SYNCED_OUTBOX_RETENTION_MS - 1).toISOString();
    const recent = now.toISOString();
    const rows = [
      item('old-synced', 'event-a', 'SYNCED', { updatedAt: old }),
      item('recent-synced', 'event-a', 'SYNCED', { updatedAt: recent }),
      item('old-pending', 'event-a', 'PENDING', { updatedAt: old }),
      item('other-device', 'event-a', 'SYNCED', { deviceId: 'device-b', updatedAt: old }),
      item('restored-other-device', 'event-a', 'SYNCED', { deviceId: 'device-b', restoredFromBackup: true, updatedAt: old }),
      item('other-owner', 'event-a', 'SYNCED', { ownerId: 'owner-b', updatedAt: old }),
      item('invalid-date', 'event-a', 'SYNCED', { updatedAt: 'invalid' }),
    ];
    await db.outbox.bulkPut(rows);
    await db.guests.put(rows[0].payload);

    await expect(collectSyncedOutbox(ownerId, now)).resolves.toBe(2);
    expect((await db.outbox.toArray()).map((row) => row.id).sort()).toEqual(['invalid-date', 'old-pending', 'other-device', 'other-owner', 'recent-synced']);
    expect(await db.guests.get('guest-old-synced')).toBeDefined();
  });
});
