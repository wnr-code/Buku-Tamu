import { beforeEach, describe, expect, it } from 'vitest';
import { createRememberMeStorage, getRememberMePreference, setRememberMePreference } from './auth-storage';

class MemoryStorage implements Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  private values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
  removeItem(key: string): void { this.values.delete(key); }
}

describe('remember-me authentication storage', () => {
  let persistent: MemoryStorage;
  let temporary: MemoryStorage;

  beforeEach(() => {
    persistent = new MemoryStorage();
    temporary = new MemoryStorage();
  });

  it('preserves the persistent-session default and stores an opted-out session only for the tab', () => {
    const adapter = createRememberMeStorage(persistent, temporary);
    expect(getRememberMePreference(persistent)).toBe(true);
    adapter.setItem('auth-token', 'persistent-session');
    expect(persistent.getItem('auth-token')).toBe('persistent-session');

    setRememberMePreference(false, persistent);
    adapter.setItem('auth-token', 'temporary-session');
    expect(temporary.getItem('auth-token')).toBe('temporary-session');
    expect(persistent.getItem('auth-token')).toBeNull();
    expect(adapter.getItem('auth-token')).toBe('temporary-session');
  });

  it('moves a refreshed session to persistent storage and removes both copies on logout', () => {
    const adapter = createRememberMeStorage(persistent, temporary);
    setRememberMePreference(false, persistent);
    adapter.setItem('auth-token', 'temporary-session');
    setRememberMePreference(true, persistent);
    adapter.setItem('auth-token', 'refreshed-session');
    expect(persistent.getItem('auth-token')).toBe('refreshed-session');
    expect(temporary.getItem('auth-token')).toBeNull();

    adapter.removeItem('auth-token');
    expect(adapter.getItem('auth-token')).toBeNull();
  });
});
