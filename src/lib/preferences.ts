type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

function syncFailureKey(accountId: string): string {
  return `bukutamu.sync-failure-notifications.${accountId}`;
}

export function getSyncFailureNotificationsEnabled(accountId: string, storage: PreferenceStorage = localStorage): boolean {
  try { return storage.getItem(syncFailureKey(accountId)) !== '0'; } catch { return true; }
}

export function setSyncFailureNotificationsEnabled(accountId: string, enabled: boolean, storage: PreferenceStorage = localStorage): boolean {
  try {
    storage.setItem(syncFailureKey(accountId), enabled ? '1' : '0');
    return true;
  } catch {
    return false;
  }
}
