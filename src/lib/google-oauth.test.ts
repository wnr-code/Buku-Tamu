import { describe, expect, it } from 'vitest';
import {
  ANDROID_GOOGLE_OAUTH_REDIRECT, finishAndroidGoogleOAuthCallback, parseAndroidGoogleOAuthCallback,
} from './google-oauth';

describe('Android Google OAuth deep links', () => {
  it('uses the package-scoped app callback', () => {
    expect(ANDROID_GOOGLE_OAUTH_REDIRECT).toBe('id.bukutamu.app://auth/callback');
  });

  it('extracts only an authorization code from the exact callback origin', () => {
    expect(parseAndroidGoogleOAuthCallback('id.bukutamu.app://auth/callback?code=sample-code'))
      .toEqual({ kind: 'code', code: 'sample-code' });
  });

  it('handles OAuth errors without exposing provider details', () => {
    expect(parseAndroidGoogleOAuthCallback('id.bukutamu.app://auth/callback?error=access_denied&error_description=cancelled'))
      .toEqual({ kind: 'error' });
  });

  it.each([
    'https://bukutamu.cgs.my.id/auth/callback?code=sample-code',
    'id.bukutamu.app://evil/callback?code=sample-code',
    'id.bukutamu.app://auth/other?code=sample-code',
    'not a URL',
  ])('ignores non-app or malformed callbacks (%s)', (url) => {
    expect(parseAndroidGoogleOAuthCallback(url)).toEqual({ kind: 'ignore' });
  });

  it('exchanges a successful PKCE code and reloads the app on the dashboard', async () => {
    const codes: string[] = [];
    const redirects: string[] = [];
    const result = await finishAndroidGoogleOAuthCallback(
      'id.bukutamu.app://auth/callback?code=sample-code',
      async (code) => { codes.push(code); return { error: null }; },
      (path) => redirects.push(path),
    );

    expect(codes).toEqual(['sample-code']);
    expect(redirects).toEqual(['/app']);
    expect(result).toBe('success');
  });

  it('returns to login when PKCE code exchange fails', async () => {
    const redirects: string[] = [];
    const result = await finishAndroidGoogleOAuthCallback(
      'id.bukutamu.app://auth/callback?code=bad-code',
      async () => ({ error: new Error('exchange failed') }),
      (path) => redirects.push(path),
    );

    expect(redirects).toEqual(['/login?oauth=google-error']);
    expect(result).toBe('error');
  });

  it('fails closed when the app callback has no code', async () => {
    const redirects: string[] = [];
    const result = await finishAndroidGoogleOAuthCallback(
      'id.bukutamu.app://auth/callback',
      async () => ({ error: null }),
      (path) => redirects.push(path),
    );

    expect(parseAndroidGoogleOAuthCallback('id.bukutamu.app://auth/callback'))
      .toEqual({ kind: 'error' });
    expect(redirects).toEqual(['/login?oauth=google-error']);
    expect(result).toBe('error');
  });
});
