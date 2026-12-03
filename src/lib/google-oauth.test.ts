import { describe, expect, it } from 'vitest';
import { ANDROID_GOOGLE_OAUTH_REDIRECT, parseAndroidGoogleOAuthCallback } from './google-oauth';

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

  it('fails closed when the app callback has no code', () => {
    expect(parseAndroidGoogleOAuthCallback('id.bukutamu.app://auth/callback'))
      .toEqual({ kind: 'error' });
  });
});
