import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = { value: false };
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => native.value, getPlatform: () => 'android' },
}));
vi.mock('./supabase', () => ({ publicApiUrl: 'https://bukutamu.cgs.my.id' }));

describe('publicGuestPageUrl', () => {
  beforeEach(() => { native.value = false; });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('uses the production public origin inside the Android app, never localhost', async () => {
    native.value = true;
    vi.stubGlobal('window', { location: { origin: 'https://localhost' } });
    const { publicGuestPageUrl } = await import('./public-links');
    const url = publicGuestPageUrl('kajian-rutin-alumni', '#formulir');
    expect(url).toBe('https://bukutamu.cgs.my.id/e/kajian-rutin-alumni#formulir');
    expect(url).not.toContain('localhost');
  });

  it('keeps the current origin on Web', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://web.example' } });
    const { publicGuestPageUrl } = await import('./public-links');
    expect(publicGuestPageUrl('slug-a')).toBe('https://web.example/e/slug-a');
  });
});
