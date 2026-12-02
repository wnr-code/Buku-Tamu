export interface BrowserStorageStatus {
  supported: boolean;
  usage: number | null;
  quota: number | null;
  persistence: 'persistent' | 'best-effort' | 'unknown' | 'unsupported';
  canRequestPersistence: boolean;
}

function defaultManager(): StorageManager | undefined {
  return typeof navigator !== 'undefined' ? navigator.storage : undefined;
}

/** Storage APIs can disappear or reject in private/embedded contexts; fail closed. */
export async function readBrowserStorageStatus(manager = defaultManager()): Promise<BrowserStorageStatus> {
  if (!manager) {
    return { supported: false, usage: null, quota: null, persistence: 'unsupported', canRequestPersistence: false };
  }
  const [estimate, persisted] = await Promise.allSettled([
    typeof manager.estimate === 'function' ? manager.estimate() : Promise.resolve(undefined),
    typeof manager.persisted === 'function' ? manager.persisted() : Promise.resolve(undefined),
  ]);
  const usage = estimate.status === 'fulfilled' && typeof estimate.value?.usage === 'number' ? estimate.value.usage : null;
  const quota = estimate.status === 'fulfilled' && typeof estimate.value?.quota === 'number' ? estimate.value.quota : null;
  const persistence = persisted.status === 'fulfilled' && typeof persisted.value === 'boolean'
    ? persisted.value ? 'persistent' : 'best-effort'
    : 'unknown';
  return {
    supported: true,
    usage,
    quota,
    persistence,
    canRequestPersistence: persistence === 'best-effort' && typeof manager.persist === 'function',
  };
}

export type PersistenceRequestResult = 'granted' | 'denied' | 'unsupported' | 'error';

/** Called only from an explicit user action; a denial is not a data failure. */
export async function requestBrowserStoragePersistence(manager = defaultManager()): Promise<PersistenceRequestResult> {
  if (!manager || typeof manager.persist !== 'function') return 'unsupported';
  try { return await manager.persist() ? 'granted' : 'denied'; }
  catch { return 'error'; }
}
