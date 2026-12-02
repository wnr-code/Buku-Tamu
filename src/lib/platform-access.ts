import type { AppUser } from '../types';

const PLATFORM_PREVIEW_KEY = 'demo.platform-admin-preview';

export function isPlatformPreviewActive(): boolean {
  return sessionStorage.getItem(PLATFORM_PREVIEW_KEY) === '1';
}

export function startPlatformPreview(): void {
  sessionStorage.setItem(PLATFORM_PREVIEW_KEY, '1');
}

export function stopPlatformPreview(): void {
  sessionStorage.removeItem(PLATFORM_PREVIEW_KEY);
}

export function canAccessPlatform(
  role: AppUser['role'] | undefined,
  isDemo: boolean,
  previewActive: boolean,
): boolean {
  if (!role) return false;
  return role === 'platform_admin' || (isDemo && previewActive);
}
