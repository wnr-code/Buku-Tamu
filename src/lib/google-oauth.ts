import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { supabase } from './supabase';

/** Must also be added to Supabase Auth's redirect URL allow list. */
export const ANDROID_GOOGLE_OAUTH_REDIRECT = 'id.bukutamu.app://auth/callback';

export type GoogleOAuthCallback =
  | { kind: 'ignore' }
  | { kind: 'error' }
  | { kind: 'code'; code: string };

export function parseAndroidGoogleOAuthCallback(rawUrl: string): GoogleOAuthCallback {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'id.bukutamu.app:' || url.hostname !== 'auth' || url.pathname !== '/callback') {
      return { kind: 'ignore' };
    }
    if (url.searchParams.has('error')) return { kind: 'error' };
    const code = url.searchParams.get('code');
    return code ? { kind: 'code', code } : { kind: 'error' };
  } catch {
    return { kind: 'ignore' };
  }
}

export async function startAndroidGoogleOAuth(): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    throw new Error('Login Google Android hanya tersedia di aplikasi Android.');
  }
  if (!supabase) throw new Error('Supabase belum dikonfigurasi.');

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: ANDROID_GOOGLE_OAUTH_REDIRECT,
      skipBrowserRedirect: true,
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error) throw error;
  if (!data.url) throw new Error('URL login Google tidak tersedia.');

  await Browser.open({ url: data.url });
}

let initialization: Promise<void> | undefined;
const handledCallbacks = new Set<string>();

/** Register the native deep-link listener before the app renders, including cold starts. */
export function initializeAndroidGoogleOAuth(): Promise<void> {
  if (initialization) return initialization;
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return Promise.resolve();

  initialization = (async () => {
    const { App } = await import('@capacitor/app');

    const handleUrl = async (rawUrl: string) => {
      const callback = parseAndroidGoogleOAuthCallback(rawUrl);
      if (callback.kind === 'ignore' || handledCallbacks.has(rawUrl)) return;
      handledCallbacks.add(rawUrl);

      try {
        await Browser.close().catch(() => undefined);
        if (callback.kind !== 'code') throw new Error('Google OAuth callback did not contain an authorization code.');
        if (!supabase) throw new Error('Supabase belum dikonfigurasi.');

        const { error } = await supabase.auth.exchangeCodeForSession(callback.code);
        if (error) throw error;
        navigateTo('/app');
      } catch {
        navigateTo('/login?oauth=google-error');
      }
    };

    await App.addListener('appUrlOpen', ({ url }) => { void handleUrl(url); });
    const launch = await App.getLaunchUrl();
    if (launch?.url) await handleUrl(launch.url);
  })();

  return initialization;
}

function navigateTo(path: string): void {
  window.history.replaceState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function googleOAuthErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (message.includes('provider') || message.includes('google')) {
    return 'Login Google belum dikonfigurasi. Periksa provider Google dan client OAuth di Supabase Auth.';
  }
  if (message.includes('redirect') || message.includes('uri')) {
    return 'Alamat callback Android belum diizinkan di pengaturan Supabase Auth.';
  }
  return 'Tidak dapat memulai login Google. Silakan coba lagi.';
}
