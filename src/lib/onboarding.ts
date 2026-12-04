export const ONBOARDING_STORAGE_KEY = 'bukutamu.onboarding.v1';

type OnboardingStorage = Pick<Storage, 'getItem' | 'setItem'>;

// Public guest pages and legal pages must never be hidden behind the introduction.
const ALWAYS_OPEN_PREFIXES = ['/e/', '/legal/'];

export function hasSeenOnboarding(storage: OnboardingStorage = localStorage): boolean {
  try {
    return storage.getItem(ONBOARDING_STORAGE_KEY) === '1';
  } catch {
    // If storage cannot be read, do not block the app behind the introduction.
    return true;
  }
}

export function markOnboardingSeen(storage: OnboardingStorage = localStorage): void {
  try {
    storage.setItem(ONBOARDING_STORAGE_KEY, '1');
  } catch {
    // Without storage the introduction may show again next launch; nothing else depends on it.
  }
}

export function shouldShowOnboarding(input: { native: boolean; pathname: string; seen: boolean }): boolean {
  return input.native && !input.seen && !ALWAYS_OPEN_PREFIXES.some((prefix) => input.pathname.startsWith(prefix));
}
