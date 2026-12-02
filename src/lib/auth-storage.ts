const REMEMBER_ME_KEY = 'bukutamu.remember-me';

type StorageAdapter = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Default preserves existing persistent sessions; opting out keeps the session in this tab only. */
export function getRememberMePreference(storage: StorageAdapter = localStorage): boolean {
  try { return storage.getItem(REMEMBER_ME_KEY) !== '0'; } catch { return true; }
}

export function setRememberMePreference(remember: boolean, storage: StorageAdapter = localStorage): void {
  storage.setItem(REMEMBER_ME_KEY, remember ? '1' : '0');
}

/**
 * Supabase writes through this adapter on login and token refresh. Session data is
 * never mirrored to both stores, so logging out removes it from either location.
 */
export function createRememberMeStorage(
  persistent: StorageAdapter = localStorage,
  temporary: StorageAdapter = sessionStorage,
): StorageAdapter {
  return {
    getItem(key) {
      return temporary.getItem(key) ?? persistent.getItem(key);
    },
    setItem(key, value) {
      const target = getRememberMePreference(persistent) ? persistent : temporary;
      const other = target === persistent ? temporary : persistent;
      other.removeItem(key);
      target.setItem(key, value);
    },
    removeItem(key) {
      temporary.removeItem(key);
      persistent.removeItem(key);
    },
  };
}

// Resolve browser globals lazily so non-browser tests and build tooling can import Supabase helpers.
export const rememberMeStorage: StorageAdapter = {
  getItem: (key) => createRememberMeStorage().getItem(key),
  setItem: (key, value) => createRememberMeStorage().setItem(key, value),
  removeItem: (key) => createRememberMeStorage().removeItem(key),
};
