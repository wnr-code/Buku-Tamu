import type { CSSProperties } from 'react';
import type { EventType } from '../types';

export type ThemeCategory = 'Pernikahan' | 'Khitanan' | 'Aqiqah' | 'Syukuran' | 'Acara formal';
export type ThemeTier = 'free' | 'premium';
export type ThemePreviewMode = 'form' | 'checkin' | 'success' | 'signage';

export interface ThemeDefinition {
  id: string;
  name: string;
  category: ThemeCategory;
  tier: ThemeTier;
  tagline: string;
  description: string;
  motif: 'royal' | 'floral' | 'geometric' | 'sky' | 'botanical' | 'minimal' | 'stars';
  colors: {
    background: string;
    surface: string;
    foreground: string;
    muted: string;
    accent: string;
    accentForeground: string;
    soft: string;
    border: string;
  };
  personalizations: string[];
  /** Universal designs can be reused outside their display category. */
  universal?: boolean;
}

const palettes = {
  gold: { background: '#f8f3e8', surface: '#fffdf7', foreground: '#342817', muted: '#70614b', accent: '#7f5d24', accentForeground: '#fffdf7', soft: '#eee1bd', border: '#ddc892' },
  blush: { background: '#fff3f3', surface: '#fffafa', foreground: '#4e2932', muted: '#7b5b62', accent: '#9e465b', accentForeground: '#fffafa', soft: '#f6dce1', border: '#e9bdc7' },
  burgundy: { background: '#f7eded', surface: '#fff9f7', foreground: '#40151f', muted: '#745259', accent: '#7d2038', accentForeground: '#fff8ef', soft: '#ead0d3', border: '#cfa4ab' },
  emerald: { background: '#eef7f1', surface: '#fafffb', foreground: '#163c30', muted: '#526a5f', accent: '#197252', accentForeground: '#f7fff9', soft: '#d3eadb', border: '#add2bb' },
  sky: { background: '#eff8ff', surface: '#fbfdff', foreground: '#17344f', muted: '#54697b', accent: '#2f699d', accentForeground: '#ffffff', soft: '#d5eaff', border: '#b1d2ee' },
  prince: { background: '#f2f1ff', surface: '#fbfaff', foreground: '#2d2956', muted: '#615c80', accent: '#6453ac', accentForeground: '#ffffff', soft: '#dfdbfa', border: '#c0b8e9' },
  pastel: { background: '#fff8f1', surface: '#fffdfb', foreground: '#483a39', muted: '#71605c', accent: '#935153', accentForeground: '#ffffff', soft: '#f4dfd6', border: '#e4c8bf' },
  botanical: { background: '#f2f6ed', surface: '#fcfdf8', foreground: '#2e3d2b', muted: '#5d6757', accent: '#566b42', accentForeground: '#ffffff', soft: '#dfe8d2', border: '#bfcdab' },
  islamic: { background: '#f4f6ec', surface: '#fffef7', foreground: '#303c2c', muted: '#5f6657', accent: '#556a3d', accentForeground: '#fffef7', soft: '#e4e6c8', border: '#c9cca2' },
  ivory: { background: '#faf8f2', surface: '#ffffff', foreground: '#34332f', muted: '#6a675f', accent: '#75654d', accentForeground: '#ffffff', soft: '#eee9dc', border: '#ddd5c4' },
  earth: { background: '#f6f0e7', surface: '#fffaf3', foreground: '#413329', muted: '#695c50', accent: '#7a563d', accentForeground: '#fffaf3', soft: '#e8d8c5', border: '#d2bba2' },
  modernGreen: { background: '#eef5f2', surface: '#ffffff', foreground: '#18342d', muted: '#566962', accent: '#16725a', accentForeground: '#ffffff', soft: '#d5e9e1', border: '#add0c2' },
  black: { background: '#111111', surface: '#1c1b1a', foreground: '#f4ead5', muted: '#b4a88f', accent: '#d1aa60', accentForeground: '#17130c', soft: '#353027', border: '#625238' },
  navy: { background: '#edf2f8', surface: '#ffffff', foreground: '#14253e', muted: '#576374', accent: '#254e7d', accentForeground: '#ffffff', soft: '#d9e3f0', border: '#b9c9dd' },
  mono: { background: '#f1f1f0', surface: '#fdfdfc', foreground: '#242524', muted: '#60625f', accent: '#414642', accentForeground: '#ffffff', soft: '#dedfdd', border: '#c2c5c0' },
} satisfies Record<string, ThemeDefinition['colors']>;

export const THEMES: ThemeDefinition[] = [
  { id: 'royal-gold', name: 'Royal Gold', category: 'Pernikahan', tier: 'premium', tagline: 'Klasik, hangat, dan berwibawa', description: 'Ornamen geometris emas dengan ruang putih yang lapang untuk resepsi formal.', motif: 'royal', colors: palettes.gold, personalizations: ['Ornamen emas', 'Tipografi editorial', 'Kartu formulir klasik'] },
  { id: 'blush-romance', name: 'Blush Romance', category: 'Pernikahan', tier: 'premium', tagline: 'Lembut dan romantis', description: 'Nuansa blush dengan aksen floral yang tetap terbaca jelas pada layar ponsel.', motif: 'floral', colors: palettes.blush, personalizations: ['Aksen floral', 'Gradien lembut', 'Segel konfirmasi romantis'] },
  { id: 'burgundy-heritage', name: 'Burgundy', category: 'Pernikahan', tier: 'premium', tagline: 'Elegan dan penuh karakter', description: 'Kombinasi burgundy dan ivory untuk acara adat maupun resepsi malam.', motif: 'royal', colors: palettes.burgundy, personalizations: ['Bingkai heritage', 'Aksen burgundy', 'Papan QR berkontras tinggi'] },
  { id: 'islamic-emerald', name: 'Islamic Emerald', category: 'Khitanan', tier: 'premium', tagline: 'Tenang dan penuh syukur', description: 'Hijau emerald dengan geometri islami yang ramah untuk semua usia.', motif: 'geometric', colors: palettes.emerald, personalizations: ['Pola geometris', 'Hijau emerald', 'Ikon kehadiran lembut'] },
  { id: 'sky-blue-joy', name: 'Sky Blue', category: 'Khitanan', tier: 'premium', tagline: 'Ceria dan ringan', description: 'Aksen langit dan awan untuk pengalaman check-in yang ceria.', motif: 'sky', colors: palettes.sky, personalizations: ['Motif langit', 'Tombol biru', 'Animasi konfirmasi ringan'] },
  { id: 'little-prince', name: 'Little Prince', category: 'Khitanan', tier: 'premium', tagline: 'Playful namun tetap rapi', description: 'Karakter bintang dan royal blue muda tanpa ilustrasi raster berat.', motif: 'stars', colors: palettes.prince, personalizations: ['Motif bintang', 'Aksen violet', 'Kartu sukses playful'] },
  { id: 'soft-pastel', name: 'Soft Pastel', category: 'Aqiqah', tier: 'premium', tagline: 'Hangat dan bersahabat', description: 'Pastel lembut dengan hierarki form sederhana dan nyaman dibaca.', motif: 'floral', colors: palettes.pastel, personalizations: ['Pastel hangat', 'Permukaan lembut', 'Ikon keluarga'] },
  { id: 'botanical-bloom', name: 'Botanical', category: 'Aqiqah', tier: 'premium', tagline: 'Natural dan menenangkan', description: 'Motif daun dan hijau zaitun untuk syukuran keluarga yang natural.', motif: 'botanical', colors: palettes.botanical, personalizations: ['Motif daun', 'Hijau zaitun', 'Ornamen sukses botanical'] },
  { id: 'islamic-olive', name: 'Islamic', category: 'Aqiqah', tier: 'premium', tagline: 'Sederhana dan bermakna', description: 'Pola islami bernuansa olive dengan papan petunjuk yang mudah dibaca.', motif: 'geometric', colors: palettes.islamic, personalizations: ['Geometri islami', 'Aksen olive', 'Papan QR ivory'] },
  { id: 'clean-ivory', name: 'Clean Ivory', category: 'Syukuran', tier: 'premium', tagline: 'Bersih dan fleksibel', description: 'Tampilan ivory minimal yang cocok untuk berbagai acara, termasuk kategori tanpa tema khusus.', motif: 'minimal', colors: palettes.ivory, personalizations: ['Layout minimal', 'Aksen netral', 'Fokus keterbacaan'], universal: true },
  { id: 'earth-tone', name: 'Earth Tone', category: 'Syukuran', tier: 'premium', tagline: 'Natural dan akrab', description: 'Palet tanah yang hangat dengan ornamen organik yang tidak ramai.', motif: 'botanical', colors: palettes.earth, personalizations: ['Palet tanah', 'Ornamen organik', 'Kartu sambutan hangat'] },
  { id: 'modern-green', name: 'Modern Green', category: 'Syukuran', tier: 'free', tagline: 'Segar dan kontemporer', description: 'Hijau modern, bentuk tegas, dan transisi cepat untuk penerimaan tamu semua kategori.', motif: 'minimal', colors: palettes.modernGreen, personalizations: ['Hijau kontemporer', 'Kartu tegas', 'Transisi micro-interaction'], universal: true },
  { id: 'black-luxury', name: 'Black Luxury', category: 'Acara formal', tier: 'premium', tagline: 'Premium dan dramatis', description: 'Kontras gelap-emas untuk gala, peluncuran, dan acara formal malam.', motif: 'royal', colors: palettes.black, personalizations: ['Mode gelap', 'Aksen emas', 'Papan QR kontras tinggi'] },
  { id: 'modern-navy', name: 'Modern Navy', category: 'Acara formal', tier: 'premium', tagline: 'Profesional dan tegas', description: 'Navy korporat dengan grid modern untuk seminar dan acara resmi.', motif: 'minimal', colors: palettes.navy, personalizations: ['Grid korporat', 'Aksen navy', 'Check-in profesional'] },
  { id: 'executive-mono', name: 'Executive Mono', category: 'Acara formal', tier: 'premium', tagline: 'Minimal dan fokus', description: 'Monokrom tenang dengan detail presisi untuk acara eksekutif.', motif: 'minimal', colors: palettes.mono, personalizations: ['Palet monokrom', 'Garis presisi', 'Animasi halus'] },
];

export const THEME_CATEGORIES: ThemeCategory[] = ['Pernikahan', 'Khitanan', 'Aqiqah', 'Syukuran', 'Acara formal'];

export type ThemeGalleryCategory = ThemeCategory | 'Semua';
export type ThemeGalleryTier = ThemeTier | 'all';

export interface ThemeGalleryFilters {
  category?: ThemeGalleryCategory;
  tier?: ThemeGalleryTier;
  search?: string;
}

const DEFAULT_IDS: Record<ThemeCategory, string> = {
  Pernikahan: 'modern-green', Khitanan: 'modern-green', Aqiqah: 'modern-green', Syukuran: 'modern-green', 'Acara formal': 'modern-green',
};

const EVENT_THEME_CATEGORIES: Partial<Record<EventType, ThemeCategory>> = {
  Pernikahan: 'Pernikahan', Khitanan: 'Khitanan', Aqiqah: 'Aqiqah', Syukuran: 'Syukuran',
  'Ulang tahun': 'Syukuran', Pengajian: 'Syukuran', 'Acara formal': 'Acara formal', Lainnya: 'Syukuran',
};

function galleryCategoryForEvent(type: EventType | string | undefined): ThemeCategory | null {
  return type ? EVENT_THEME_CATEGORIES[type as EventType] || null : null;
}

function isThemeCompatibleWithEvent(theme: ThemeDefinition, type: EventType | string | undefined): boolean {
  const category = galleryCategoryForEvent(type);
  return Boolean(theme.universal || (category && theme.category === category));
}

export function normalizeThemeCategory(type: EventType | string | undefined): ThemeCategory {
  return galleryCategoryForEvent(type) || 'Syukuran';
}

/** Filter the gallery without ever exposing a design that cannot be used by this event. */
export function filterThemesForEvent(
  eventType: EventType | string | undefined,
  filters: ThemeGalleryFilters = {},
): ThemeDefinition[] {
  const category = filters.category || 'Semua';
  const tier = filters.tier || 'all';
  const query = filters.search?.trim().toLocaleLowerCase('id-ID') || '';

  return THEMES.filter((theme) =>
    isThemeCompatibleWithEvent(theme, eventType)
    && (category === 'Semua' || theme.category === category || theme.universal)
    && (tier === 'all' || theme.tier === tier)
    && (!query || theme.name.toLocaleLowerCase('id-ID').includes(query)),
  );
}

export function getTheme(themeId: string | null | undefined): ThemeDefinition | undefined {
  return THEMES.find((theme) => theme.id === themeId);
}

export function getDefaultTheme(type: EventType | string | undefined): ThemeDefinition {
  const category = normalizeThemeCategory(type);
  return THEMES.find((theme) => theme.id === DEFAULT_IDS[category] && theme.tier === 'free') || THEMES[0];
}

export function resolveEventTheme(themeId: string | null | undefined, type: EventType | string | undefined, premiumAllowed = true): ThemeDefinition {
  const category = normalizeThemeCategory(type);
  const selected = getTheme(themeId);
  if (selected && isThemeCompatibleWithEvent(selected, type) && (selected.tier === 'free' || premiumAllowed)) return selected;
  const freeFallback = THEMES.find((theme) => theme.category === category && theme.tier === 'free' && isThemeCompatibleWithEvent(theme, type));
  return freeFallback || getDefaultTheme(type);
}

export function themeVariables(theme: ThemeDefinition): CSSProperties {
  return {
    '--theme-bg': theme.colors.background,
    '--theme-surface': theme.colors.surface,
    '--theme-fg': theme.colors.foreground,
    '--theme-muted': theme.colors.muted,
    '--theme-accent': theme.colors.accent,
    '--theme-accent-fg': theme.colors.accentForeground,
    '--theme-soft': theme.colors.soft,
    '--theme-border': theme.colors.border,
  } as CSSProperties;
}

export function canApplyTheme(theme: ThemeDefinition, premiumAllowed: boolean, galleryEnabled = true): boolean {
  return galleryEnabled && (theme.tier === 'free' || premiumAllowed);
}
