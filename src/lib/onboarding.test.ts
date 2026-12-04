import { describe, expect, it } from 'vitest';
import { hasSeenOnboarding, markOnboardingSeen, ONBOARDING_STORAGE_KEY, shouldShowOnboarding } from './onboarding';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}

describe('onboarding', () => {
  it('shows the introduction once on Android at the app entry', () => {
    expect(shouldShowOnboarding({ native: true, pathname: '/', seen: false })).toBe(true);
    expect(shouldShowOnboarding({ native: true, pathname: '/login', seen: false })).toBe(true);
    expect(shouldShowOnboarding({ native: true, pathname: '/', seen: true })).toBe(false);
  });

  it('never shows it on Web and never blocks public guest or legal pages', () => {
    expect(shouldShowOnboarding({ native: false, pathname: '/', seen: false })).toBe(false);
    expect(shouldShowOnboarding({ native: true, pathname: '/e/acara-a', seen: false })).toBe(false);
    expect(shouldShowOnboarding({ native: true, pathname: '/legal/privacy', seen: false })).toBe(false);
  });

  it('remembers completion and treats unreadable storage as already seen', () => {
    const storage = memoryStorage();
    expect(hasSeenOnboarding(storage)).toBe(false);
    markOnboardingSeen(storage);
    expect(hasSeenOnboarding(storage)).toBe(true);
    expect(storage.getItem(ONBOARDING_STORAGE_KEY)).toBe('1');
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(hasSeenOnboarding(broken)).toBe(true);
    expect(() => markOnboardingSeen(broken)).not.toThrow();
  });
});
