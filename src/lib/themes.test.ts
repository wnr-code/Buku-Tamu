import { describe, expect, it } from 'vitest';
import { canApplyTheme, getDefaultTheme, resolveEventTheme, THEMES } from './themes';

describe('theme registry and entitlement fallback', () => {
  it('contains exactly four Free and eleven Premium themes with unique IDs', () => {
    expect(THEMES).toHaveLength(15);
    expect(new Set(THEMES.map((theme) => theme.id)).size).toBe(15);
    expect(THEMES.filter((theme) => theme.tier === 'free')).toHaveLength(4);
    expect(THEMES.filter((theme) => theme.tier === 'premium')).toHaveLength(11);
    expect(THEMES.every((theme) => theme.personalizations.length > 0 && theme.description.length > 0)).toBe(true);
  });

  it('allows Free preview/use without a subscription but locks Premium application', () => {
    const free = THEMES.find((theme) => theme.id === 'royal-gold')!;
    const premium = THEMES.find((theme) => theme.id === 'black-luxury')!;
    expect(canApplyTheme(free, false, true)).toBe(true);
    expect(canApplyTheme(premium, false, true)).toBe(false);
    expect(canApplyTheme(premium, true, true)).toBe(true);
    expect(canApplyTheme(free, true, false)).toBe(false);
  });

  it('falls back to a valid Free theme without deleting the requested preference', () => {
    expect(resolveEventTheme('black-luxury', 'Acara formal', false).id).toBe('clean-ivory');
    expect(resolveEventTheme('black-luxury', 'Acara formal', true).id).toBe('black-luxury');
    expect(resolveEventTheme('missing-theme', 'Pernikahan', true).id).toBe('royal-gold');
    expect(resolveEventTheme('black-luxury', 'Pernikahan', true).id).toBe('royal-gold');
  });

  it('uses Clean Ivory as the universal Free fallback for categories without a dedicated Free design', () => {
    for (const type of ['Ulang tahun', 'Pengajian', 'Syukuran', 'Acara formal', 'Lainnya'] as const) {
      expect(getDefaultTheme(type)).toMatchObject({ id: 'clean-ivory', tier: 'free', universal: true });
    }
  });
});
