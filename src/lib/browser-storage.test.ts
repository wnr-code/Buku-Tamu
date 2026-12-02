import { describe, expect, it, vi } from 'vitest';
import { readBrowserStorageStatus, requestBrowserStoragePersistence } from './browser-storage';

describe('browser storage persistence', () => {
  it('reports unsupported storage without throwing', async () => {
    await expect(readBrowserStorageStatus(undefined)).resolves.toMatchObject({ supported: false, persistence: 'unsupported' });
    expect(await requestBrowserStoragePersistence(undefined)).toBe('unsupported');
  });

  it('reads estimate and current persistence independently', async () => {
    const manager = {
      estimate: vi.fn(async () => ({ usage: 1024, quota: 4096 })),
      persisted: vi.fn(async () => false),
      persist: vi.fn(async () => true),
    } as unknown as StorageManager;
    await expect(readBrowserStorageStatus(manager)).resolves.toEqual({
      supported: true, usage: 1024, quota: 4096, persistence: 'best-effort', canRequestPersistence: true,
    });
    expect(await requestBrowserStoragePersistence(manager)).toBe('granted');
    expect(manager.persist).toHaveBeenCalledTimes(1);
  });

  it('does not claim persistence after denial or API errors', async () => {
    const denied = { persisted: async () => false, persist: async () => false } as unknown as StorageManager;
    expect(await requestBrowserStoragePersistence(denied)).toBe('denied');
    const failed = { persisted: async () => { throw new Error('blocked'); }, persist: async () => { throw new Error('blocked'); } } as unknown as StorageManager;
    await expect(readBrowserStorageStatus(failed)).resolves.toMatchObject({ persistence: 'unknown', canRequestPersistence: false, usage: null });
    expect(await requestBrowserStoragePersistence(failed)).toBe('error');
  });

  it('does not request persistence when the browser says it is already persistent', async () => {
    const manager = { estimate: async () => ({}), persisted: async () => true, persist: vi.fn() } as unknown as StorageManager;
    await expect(readBrowserStorageStatus(manager)).resolves.toMatchObject({ persistence: 'persistent', canRequestPersistence: false });
  });
});
