import { describe, expect, it } from 'vitest';
import { nextNativeRevision, shouldRestoreNativeSnapshot } from './native-sqlite';

describe('native SQLite recovery revision', () => {
  it('restores only a native snapshot newer than WebView metadata', () => {
    expect(shouldRestoreNativeSnapshot(101, 100)).toBe(true);
    expect(shouldRestoreNativeSnapshot(100, 100)).toBe(false);
    expect(shouldRestoreNativeSnapshot(99, 100)).toBe(false);
  });

  it('stays monotonic when writes share the same millisecond', () => {
    const first = nextNativeRevision(1000, 1000, 1000);
    const second = nextNativeRevision(1000, first, first);
    expect(first).toBe(1001);
    expect(second).toBe(1002);
    expect(shouldRestoreNativeSnapshot(second, first)).toBe(true);
  });
});
