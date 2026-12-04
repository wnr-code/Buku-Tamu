import { Capacitor } from '@capacitor/core';
import { publicApiUrl } from './supabase';

/**
 * Absolute guest-page URL for sharing. On native Android the WebView origin is
 * https://localhost, which guests cannot open, so the production public origin is used.
 * Web keeps its own origin; demo/preview builds without a configured origin fall back to it too.
 */
export function publicGuestPageUrl(slug: string, hash = ''): string {
  const nativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const origin = nativeAndroid && publicApiUrl ? publicApiUrl : window.location.origin;
  return `${origin.replace(/\/+$/, '')}/e/${encodeURIComponent(slug)}${hash}`;
}
