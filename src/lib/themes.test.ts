import { describe, expect, it } from 'vitest';
import { canApplyTheme, getDefaultTheme, resolveEventTheme, THEMES } from './themes';

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return (channels[0] * 0.2126) + (channels[1] * 0.7152) + (channels[2] * 0.0722);
}

function contrast(foreground: string, background: string): number {
  const [high, low] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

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

  it('keeps every text role at WCAG AA contrast on the surfaces where it is used', () => {
    const failures: string[] = [];
    for (const theme of THEMES) {
      const colors = theme.colors;
      const pairs: Array<[string, string, string, string]> = [
        ['foreground', colors.foreground, 'background', colors.background],
        ['foreground', colors.foreground, 'surface', colors.surface],
        ['foreground', colors.foreground, 'soft', colors.soft],
        ['muted', colors.muted, 'background', colors.background],
        ['muted', colors.muted, 'surface', colors.surface],
        ['muted', colors.muted, 'soft', colors.soft],
        ['accent', colors.accent, 'background', colors.background],
        ['accent', colors.accent, 'surface', colors.surface],
        ['accent', colors.accent, 'soft', colors.soft],
        ['accentForeground', colors.accentForeground, 'accent', colors.accent],
      ];
      for (const [role, foreground, surface, background] of pairs) {
        const ratio = contrast(foreground, background);
        if (ratio < 4.5) failures.push(`${theme.id}: ${role}/${surface} ${ratio.toFixed(2)}:1 (${foreground} on ${background})`);
      }
    }
    expect(failures).toEqual([]);
  });
});
