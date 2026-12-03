import { describe, expect, it } from 'vitest';
import { canApplyTheme, filterThemesForEvent, getDefaultTheme, resolveEventTheme, THEMES } from './themes';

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
  it('contains exactly one universal Free theme and fourteen Premium themes with unique IDs', () => {
    expect(THEMES).toHaveLength(15);
    expect(new Set(THEMES.map((theme) => theme.id)).size).toBe(15);
    expect(THEMES.filter((theme) => theme.tier === 'free').map((theme) => theme.id)).toEqual(['modern-green']);
    expect(THEMES.filter((theme) => theme.tier === 'premium')).toHaveLength(14);
    expect(THEMES.find((theme) => theme.id === 'modern-green')).toMatchObject({ tier: 'free', universal: true });
    expect(['royal-gold', 'islamic-emerald', 'soft-pastel', 'clean-ivory'].every((id) => THEMES.find((theme) => theme.id === id)?.tier === 'premium')).toBe(true);
    expect(THEMES.every((theme) => theme.personalizations.length > 0 && theme.description.length > 0)).toBe(true);
  });

  it('allows the single Free theme without a subscription but locks Premium application', () => {
    const free = THEMES.find((theme) => theme.id === 'modern-green')!;
    const premium = THEMES.find((theme) => theme.id === 'black-luxury')!;
    expect(canApplyTheme(free, false, true)).toBe(true);
    expect(canApplyTheme(premium, false, true)).toBe(false);
    expect(canApplyTheme(premium, true, true)).toBe(true);
    expect(canApplyTheme(free, true, false)).toBe(false);
  });

  it('falls back to universal Modern Green for legacy and unavailable requests without deleting preferences', () => {
    expect(resolveEventTheme('black-luxury', 'Acara formal', false).id).toBe('modern-green');
    expect(resolveEventTheme('black-luxury', 'Acara formal', true).id).toBe('black-luxury');
    expect(resolveEventTheme('royal-gold', 'Pernikahan', false).id).toBe('modern-green');
    expect(resolveEventTheme('royal-gold', 'Pernikahan', true).id).toBe('royal-gold');
    expect(resolveEventTheme('missing-theme', 'Pernikahan', true).id).toBe('modern-green');
    expect(resolveEventTheme('black-luxury', 'Pernikahan', true).id).toBe('modern-green');
    expect(resolveEventTheme('clean-ivory', 'Pernikahan', true).id).toBe('clean-ivory');
    expect(resolveEventTheme('clean-ivory', 'Pernikahan', false).id).toBe('modern-green');
    expect(resolveEventTheme('earth-tone', 'Ulang tahun', true).id).toBe('earth-tone');
    expect(resolveEventTheme('earth-tone', 'Kantor desa', true).id).toBe('modern-green');
  });

  it('uses Modern Green as the universal Free default for every event category', () => {
    for (const type of ['Pernikahan', 'Khitanan', 'Aqiqah', 'Ulang tahun', 'Pengajian', 'Syukuran', 'Acara formal', 'Perusahaan', 'Lainnya'] as const) {
      expect(getDefaultTheme(type)).toMatchObject({ id: 'modern-green', tier: 'free', universal: true });
    }
  });

  it('searches and filters only themes compatible with the selected event', () => {
    const allWeddingThemes = filterThemesForEvent('Pernikahan', { category: 'Semua' });
    expect(allWeddingThemes.map((theme) => theme.id)).toEqual([
      'royal-gold', 'blush-romance', 'burgundy-heritage', 'clean-ivory', 'modern-green',
    ]);
    expect(filterThemesForEvent('Pernikahan', { category: 'Semua', search: '  ROYAL ' }).map((theme) => theme.id)).toEqual(['royal-gold']);
    expect(filterThemesForEvent('Pernikahan', { category: 'Semua', search: 'sky' })).toEqual([]);
    expect(filterThemesForEvent('Pernikahan', { category: 'Semua', tier: 'free' }).map((theme) => theme.id)).toEqual(['modern-green']);
    expect(filterThemesForEvent('Pernikahan', { category: 'Acara formal' }).map((theme) => theme.id)).toEqual(['clean-ivory', 'modern-green']);
    expect(filterThemesForEvent('Ulang tahun', { category: 'Semua' }).map((theme) => theme.id)).toEqual(['clean-ivory', 'earth-tone', 'modern-green']);
    expect(filterThemesForEvent('Kantor desa', { category: 'Semua' }).map((theme) => theme.id)).toEqual(['clean-ivory', 'modern-green']);
    expect(filterThemesForEvent('Sekolah', { category: 'Semua' }).every((theme) => theme.universal)).toBe(true);
    expect(filterThemesForEvent('Aqiqah', { category: 'Semua' }).every((theme) => theme.category === 'Aqiqah' || theme.universal)).toBe(true);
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
