import { db, getDeviceId } from './db';
import type { OutboxItem } from '../types';

export const SYNCED_OUTBOX_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function unsentScopes(ownerId: string): Array<[string, string]> {
  return [[ownerId, 'PENDING'], [ownerId, 'FAILED']];
}

/** Unsent work whose event disappeared from the authoritative accessible set. */
export async function listQuarantinedOutbox(
  ownerId: string,
  accessibleEventIds: string[],
  deviceId = getDeviceId(),
): Promise<OutboxItem[]> {
  const accessible = new Set(accessibleEventIds);
  return db.outbox.where('[ownerId+status]').anyOf(unsentScopes(ownerId))
    .and((item) => (item.deviceId === deviceId || item.restoredFromBackup === true) && !accessible.has(item.eventId))
    .sortBy('createdAt');
}

export interface OutboxRecoveryFile {
  filename: string;
  contents: string;
}

/** A user-initiated, portable copy; no upload or silent server-side recovery. */
export function createOutboxRecoveryFile(items: OutboxItem[], exportedAt = new Date()): OutboxRecoveryFile {
  if (!items.length) throw new Error('Tidak ada antrean yang dapat diekspor.');
  const date = exportedAt.toISOString().slice(0, 10);
  return {
    filename: `bukutamu-pemulihan-${date}.json`,
    contents: JSON.stringify({
      format: 'bukutamu.outbox-recovery',
      version: 1,
      exportedAt: exportedAt.toISOString(),
      itemCount: items.length,
      items,
    }, null, 2),
  };
}

/**
 * Delete only the exact, still-quarantined rows approved by the user. Revalidate
 * every row in one transaction so a late cache refresh cannot broaden deletion.
 */
export async function discardQuarantinedOutbox(
  ownerId: string,
  ids: string[],
  accessibleEventIds: string[],
  deviceId = getDeviceId(),
): Promise<number> {
  const uniqueIds = [...new Set(ids)];
  if (!uniqueIds.length) return 0;
  const accessible = new Set(accessibleEventIds);
  return db.transaction('rw', db.outbox, async () => {
    const rows = await db.outbox.where('id').anyOf(uniqueIds).toArray();
    const approved = rows.filter((item) => item.ownerId === ownerId
      && (item.deviceId === deviceId || item.restoredFromBackup === true)
      && item.status !== 'SYNCED' && !accessible.has(item.eventId));
    if (approved.length !== uniqueIds.length) {
      throw new Error('Antrean berubah sebelum penghapusan. Muat ulang daftar pemulihan; tidak ada data yang dihapus.');
    }
    await db.outbox.bulkDelete(uniqueIds);
    return approved.length;
  });
}

/** Confirmed guest rows stay intact; only old synchronized queue envelopes are collected. */
export async function collectSyncedOutbox(
  ownerId: string,
  now = new Date(),
  retentionMs = SYNCED_OUTBOX_RETENTION_MS,
  deviceId = getDeviceId(),
): Promise<number> {
  const cutoff = now.getTime() - Math.max(0, retentionMs);
  const stale = await db.outbox.where('[ownerId+status]').equals([ownerId, 'SYNCED'])
    .and((item) => {
      const updatedAt = Date.parse(item.updatedAt);
      return (item.deviceId === deviceId || item.restoredFromBackup === true)
        && Number.isFinite(updatedAt) && updatedAt <= cutoff;
    }).primaryKeys();
  if (stale.length) await db.outbox.bulkDelete(stale);
  return stale.length;
}
