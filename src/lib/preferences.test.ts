import { describe, expect, it } from 'vitest';
import { getSyncFailureNotificationsEnabled, setSyncFailureNotificationsEnabled } from './preferences';

class MemoryStorage implements Pick<Storage, 'getItem' | 'setItem'> {
  private values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
}

describe('sync notification preferences', () => {
  it('defaults to enabled and persists an explicit choice per account', () => {
    const storage = new MemoryStorage();
    expect(getSyncFailureNotificationsEnabled('owner-a', storage)).toBe(true);
    expect(setSyncFailureNotificationsEnabled('owner-a', false, storage)).toBe(true);
    expect(getSyncFailureNotificationsEnabled('owner-a', storage)).toBe(false);
    expect(getSyncFailureNotificationsEnabled('owner-b', storage)).toBe(true);
  });

  it('fails safely when browser storage is unavailable', () => {
    const storage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(getSyncFailureNotificationsEnabled('owner-a', storage)).toBe(true);
    expect(setSyncFailureNotificationsEnabled('owner-a', false, storage)).toBe(false);
  });
});
