import { Check, CheckCircle2, ChevronRight, Crown, Filter, LockKeyhole, Palette, QrCode, ShieldCheck, Smartphone, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ThemePreview } from '../components/ThemePreview';
import { Badge, Button, EmptyState, Modal, Select } from '../components/UI';
import { useApp } from '../context/AppContext';
import { canApplyTheme, normalizeThemeCategory, resolveEventTheme, THEME_CATEGORIES, THEMES, type ThemeCategory, type ThemeDefinition, type ThemePreviewMode, type ThemeTier } from '../lib/themes';

const previewTabs: Array<{ id: ThemePreviewMode; label: string }> = [
  { id: 'form', label: 'Form tamu' }, { id: 'checkin', label: 'Check-in petugas' }, { id: 'success', label: 'Layar sukses' }, { id: 'signage', label: 'QR & papan petunjuk' },
];

export default function ThemeGallery() {
  const { selectedEvent, entitlement, features, isDemo, isOnline, applyEventTheme, notify } = useApp();
  const [category, setCategory] = useState<ThemeCategory | 'Semua'>(normalizeThemeCategory(selectedEvent?.type));
  const [tier, setTier] = useState<ThemeTier | 'all'>('all');
  const [previewTheme, setPreviewTheme] = useState<ThemeDefinition | null>(null);
  const [previewMode, setPreviewMode] = useState<ThemePreviewMode>('form');
  const [applying, setApplying] = useState(false);
  const galleryEnabled = features.theme_gallery !== false;
  const activeTheme = resolveEventTheme(selectedEvent?.themeId, selectedEvent?.type, true);
  const canManageTheme = selectedEvent?.isOwnEvent !== false;
  const storedThemeId = selectedEvent?.requestedThemeId || selectedEvent?.themeId;

  useEffect(() => { setCategory(normalizeThemeCategory(selectedEvent?.type)); }, [selectedEvent?.id, selectedEvent?.type]);
  const filtered = useMemo(() => THEMES.filter((theme) =>
    (category === 'Semua' || theme.category === category || theme.universal) && (tier === 'all' || theme.tier === tier),
  ), [category, tier]);

  const apply = async () => {
    if (!previewTheme || !selectedEvent || !canManageTheme) return;
    if (!canApplyTheme(previewTheme, entitlement.premium, galleryEnabled)) return;
    if (!isDemo && !isOnline) { notify('Perlu koneksi untuk mengganti tema', 'Validasi entitlement dan penyimpanan server belum dapat dilakukan offline.', 'error'); return; }
    setApplying(true);
    try {
      await applyEventTheme(selectedEvent.id, previewTheme.id);
      notify('Tema berhasil diterapkan', `${previewTheme.name} kini digunakan pada penerimaan tamu ${selectedEvent.name}.`);
      setPreviewTheme(null);
    } catch (error) { notify('Tema belum diterapkan', error instanceof Error ? error.message : 'Coba kembali.', 'error'); }
    finally { setApplying(false); }
  };

  if (!selectedEvent) return <EmptyState icon={<Palette size={25} />} title="Pilih acara terlebih dahulu" description="Tema diterapkan per acara tanpa mengubah data buku tamu." action={<Link className="button button--primary" to="/app/events">Buka daftar acara</Link>} />;

  return <div className="theme-gallery-page">
    <section className="page-heading theme-gallery-heading"><div><span className="eyebrow-pill"><Palette size={14} />PENERIMAAN TAMU</span><h2>Galeri Tema</h2><p>Pilih pengalaman visual untuk <strong>{selectedEvent.name}</strong>. Fungsi dan data buku tamu tetap sama.</p></div><div className="theme-active-summary"><span style={{ background: activeTheme.colors.accent }}><Check size={18} /></span><div><small>TEMA AKTIF</small><strong>{activeTheme.name}</strong><p>{activeTheme.tier === 'free' ? 'Free' : 'Premium'} · {activeTheme.category}</p></div></div></section>
    {storedThemeId && storedThemeId !== activeTheme.id && <div className="theme-fallback-notice"><ShieldCheck size={18} /><div><strong>Fallback Free sedang digunakan</strong><p>Tema tersimpan memerlukan entitlement aktif atau tidak lagi tersedia. Pilihan tersimpan tidak dihapus.</p></div></div>}
    {!galleryEnabled && <div className="theme-fallback-notice"><LockKeyhole size={18} /><div><strong>Galeri dinonaktifkan Super Admin</strong><p>Tema aktif tetap berjalan, tetapi perubahan tema sedang tidak tersedia.</p></div></div>}
    <section className="theme-filter-bar" aria-label="Filter tema"><div><Filter size={17} /><span>Filter koleksi</span></div><Select value={category} onChange={(event) => setCategory(event.target.value as ThemeCategory | 'Semua')} aria-label="Kategori acara"><option value="Semua">Semua kategori</option>{THEME_CATEGORIES.map((item) => <option key={item}>{item}</option>)}</Select><div className="theme-tier-filter">{(['all', 'free', 'premium'] as const).map((item) => <button key={item} className={tier === item ? 'active' : ''} onClick={() => setTier(item)}>{item === 'all' ? 'Semua' : item === 'free' ? 'Free' : <><Crown size={13} />Premium</>}</button>)}</div><Badge>{filtered.length} tema</Badge></section>
    <div className="theme-gallery-meta"><span><Sparkles size={14} />4 tema Free · 11 tema Premium</span><span>Paket akun: {entitlement.plan === 'free' ? 'Free' : entitlement.plan === 'pro' ? 'Pro' : 'Premium'} · Preview tersedia offline</span></div>
    {!canManageTheme && <div className="theme-fallback-notice"><LockKeyhole size={18} /><div><strong>Mode pratinjau petugas</strong><p>Hanya pemilik acara yang dapat mengganti tema. Tema efektif pemilik tetap ditampilkan.</p></div></div>}
    <section className="theme-card-grid">{filtered.map((theme) => {
      const locked = theme.tier === 'premium' && !entitlement.premium;
      const active = activeTheme.id === theme.id;
      return <article className={`theme-card ${active ? 'theme-card--active' : ''}`} key={theme.id}>
        <button className="theme-card__preview" onClick={() => { setPreviewTheme(theme); setPreviewMode('form'); }} aria-label={`Buka preview ${theme.name}`}><ThemePreview theme={theme} eventName={selectedEvent.name} compact />{locked && <span className="theme-lock"><LockKeyhole size={14} />Premium</span>}{active && <span className="theme-active-badge"><CheckCircle2 size={14} />Aktif</span>}</button>
        <div className="theme-card__body"><div><small>{theme.category}{theme.universal ? ' · Universal' : ''}</small><h3>{theme.name}</h3><p>{theme.tagline}</p></div><Badge tone={theme.tier === 'premium' ? 'gold' : 'green'}>{theme.tier === 'premium' ? <><Crown size={11} />Premium</> : 'Free'}</Badge></div>
        <footer><button onClick={() => { setPreviewTheme(theme); setPreviewMode('form'); }}>Lihat 4 preview<ChevronRight size={14} /></button><Button size="sm" variant={active ? 'secondary' : 'primary'} disabled={!galleryEnabled || !canManageTheme || active || locked} onClick={() => { setPreviewTheme(theme); setPreviewMode('form'); }}>{active ? 'Sedang aktif' : locked ? <><LockKeyhole size={13} />Terkunci</> : 'Terapkan'}</Button></footer>
      </article>;
    })}</section>
    <Modal open={Boolean(previewTheme)} onClose={() => { if (!applying) setPreviewTheme(null); }} title={previewTheme?.name || 'Preview tema'} description={previewTheme ? `${previewTheme.category} · ${previewTheme.tier === 'premium' ? 'Premium' : 'Free'} — ${previewTheme.description}` : undefined} size="lg">
      {previewTheme && <div className="theme-detail"><div className="theme-preview-tabs" role="tablist" aria-label="Jenis preview">{previewTabs.map((tab) => <button role="tab" aria-selected={previewMode === tab.id} className={previewMode === tab.id ? 'active' : ''} key={tab.id} onClick={() => setPreviewMode(tab.id)}>{tab.id === 'signage' ? <QrCode size={15} /> : tab.id === 'checkin' ? <Smartphone size={15} /> : tab.id === 'success' ? <CheckCircle2 size={15} /> : <Palette size={15} />}{tab.label}</button>)}</div>
        <div className="theme-detail__stage"><ThemePreview theme={previewTheme} eventName={selectedEvent.name} mode={previewMode} /></div>
        <div className="theme-personalization"><div><small>DETAIL PERSONALISASI</small><h3>Yang dapat disesuaikan</h3></div><ul>{previewTheme.personalizations.map((item) => <li key={item}><Check size={14} />{item}</li>)}</ul><p>Perubahan hanya memengaruhi presentasi. Struktur data, idempotency, outbox, dan hak akses tidak berubah.</p></div>
        <div className="theme-detail__footer"><div>{previewTheme.tier === 'premium' && !entitlement.premium ? <><Crown size={18} /><span><strong>Preview tersedia untuk semua pengguna</strong><small>Diperlukan entitlement Premium aktif untuk menerapkan.</small></span></> : <><ShieldCheck size={18} /><span><strong>Siap digunakan</strong><small>{isDemo ? 'Tema Free diterapkan pada data demo lokal.' : 'Entitlement akan diverifikasi kembali oleh backend.'}</small></span></>}</div><Button loading={applying} disabled={!galleryEnabled || !canManageTheme || (previewTheme.tier === 'premium' && !entitlement.premium) || (!isDemo && !isOnline)} onClick={() => void apply()}>{previewTheme.tier === 'premium' && !entitlement.premium ? <><LockKeyhole size={15} />Premium terkunci</> : !isDemo && !isOnline ? 'Perlu koneksi' : 'Terapkan tema'}</Button></div>
      </div>}
    </Modal>
  </div>;
}
