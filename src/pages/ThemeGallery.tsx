import { Check, CheckCircle2, ChevronRight, Crown, Filter, LockKeyhole, Palette, QrCode, RefreshCw, ShieldCheck, Smartphone, Sparkles } from '../icons';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ThemePreview } from '../components/ThemePreview';
import { Badge, Button, EmptyState, Modal, SearchInput, Select } from '../components/UI';
import { useApp } from '../context/AppContext';
import { canApplyTheme, filterThemesForEvent, normalizeThemeCategory, resolveEventTheme, THEME_CATEGORIES, type ThemeCategory, type ThemeDefinition, type ThemePreviewMode, type ThemeTier } from '../lib/themes';

const previewTabs: Array<{ id: ThemePreviewMode; label: string }> = [
  { id: 'form', label: 'Form tamu' }, { id: 'checkin', label: 'Check-in petugas' }, { id: 'success', label: 'Layar sukses' }, { id: 'signage', label: 'QR & papan petunjuk' },
];

const motifLabels: Record<ThemeDefinition['motif'], string> = {
  royal: 'Geometri royal', floral: 'Floral', geometric: 'Geometri islami', sky: 'Awan & langit',
  botanical: 'Daun botanikal', minimal: 'Garis minimal', stars: 'Bintang',
};

const colorRoles: Array<{ key: keyof ThemeDefinition['colors']; label: string }> = [
  { key: 'background', label: 'Latar' }, { key: 'surface', label: 'Permukaan' },
  { key: 'foreground', label: 'Teks utama' }, { key: 'muted', label: 'Teks sekunder' },
  { key: 'accent', label: 'Aksen' }, { key: 'accentForeground', label: 'Teks tombol' },
  { key: 'soft', label: 'Aksen lembut' }, { key: 'border', label: 'Garis & bingkai' },
];

export default function ThemeGallery() {
  const { selectedEvent, entitlement, features, isDemo, isOnline, applyEventTheme, refreshData, notify } = useApp();
  const [category, setCategory] = useState<ThemeCategory | 'Semua'>(normalizeThemeCategory(selectedEvent?.type));
  const [tier, setTier] = useState<ThemeTier | 'all'>('all');
  const [search, setSearch] = useState('');
  const [previewTheme, setPreviewTheme] = useState<ThemeDefinition | null>(null);
  const [previewMode, setPreviewMode] = useState<ThemePreviewMode>('form');
  const [confirmingApply, setConfirmingApply] = useState(false);
  const [applying, setApplying] = useState(false);
  const [restoringPurchases, setRestoringPurchases] = useState(false);
  const galleryEnabled = features.theme_gallery !== false;
  const activeTheme = resolveEventTheme(selectedEvent?.themeId, selectedEvent?.type, true);
  const canManageTheme = selectedEvent?.isOwnEvent !== false;
  const storedThemeId = selectedEvent?.requestedThemeId || selectedEvent?.themeId;

  useEffect(() => { setCategory(normalizeThemeCategory(selectedEvent?.type)); }, [selectedEvent?.id, selectedEvent?.type]);

  const filtered = useMemo(() => filterThemesForEvent(selectedEvent?.type, { category, tier, search }), [category, search, selectedEvent?.type, tier]);

  const openPreview = (theme: ThemeDefinition) => {
    setPreviewTheme(theme);
    setPreviewMode('form');
    setConfirmingApply(false);
  };

  const closePreview = () => {
    if (applying || restoringPurchases) return;
    setPreviewTheme(null);
    setConfirmingApply(false);
  };

  const requestApply = () => {
    if (!previewTheme || !selectedEvent || !canManageTheme || activeTheme.id === previewTheme.id) return;
    if (!canApplyTheme(previewTheme, entitlement.premium, galleryEnabled)) return;
    if (!isDemo && !isOnline) {
      notify('Perlu koneksi untuk mengganti tema', 'Validasi entitlement dan penyimpanan server belum dapat dilakukan offline.', 'error');
      return;
    }
    setConfirmingApply(true);
  };

  const apply = async () => {
    if (!previewTheme || !selectedEvent || !canManageTheme) return;
    if (!canApplyTheme(previewTheme, entitlement.premium, galleryEnabled)) return;
    if (!isDemo && !isOnline) {
      notify('Perlu koneksi untuk mengganti tema', 'Validasi entitlement dan penyimpanan server belum dapat dilakukan offline.', 'error');
      return;
    }
    setApplying(true);
    try {
      await applyEventTheme(selectedEvent.id, previewTheme.id);
      notify('Tema berhasil diterapkan', `${previewTheme.name} kini digunakan pada penerimaan tamu ${selectedEvent.name}.`);
      setPreviewTheme(null);
      setConfirmingApply(false);
    } catch (error) {
      notify('Tema belum diterapkan', error instanceof Error ? error.message : 'Coba kembali.', 'error');
    } finally {
      setApplying(false);
    }
  };

  const restorePurchases = async () => {
    if (isDemo) {
      notify('Pemulihan pembelian tidak tersedia', 'Mode demo tidak terhubung ke akun atau transaksi production.', 'info');
      return;
    }
    if (!isOnline) {
      notify('Perlu koneksi untuk memulihkan pembelian', 'Sambungkan perangkat agar entitlement akun dapat diverifikasi kembali.', 'error');
      return;
    }
    setRestoringPurchases(true);
    try {
      // Refresh the server entitlement and accessible event themes together. This
      // also reactivates any previously selected Premium theme without changing
      // guest records or the event's other settings.
      await refreshData();
      notify('Status pembelian diperbarui', 'Entitlement akun dan tema tersimpan telah diperiksa kembali.');
    } catch (error) {
      notify('Pembelian belum dapat dipulihkan', error instanceof Error ? error.message : 'Periksa koneksi lalu coba kembali.', 'error');
    } finally {
      setRestoringPurchases(false);
    }
  };

  if (!selectedEvent) return <EmptyState icon={<Palette size={25} />} title="Pilih acara terlebih dahulu" description="Tema diterapkan per acara tanpa mengubah data buku tamu." action={<Link className="button button--primary" to="/app/events">Buka daftar acara</Link>} />;

  return <div className="theme-gallery-page">
    <section className="page-heading theme-gallery-heading">
      <div><span className="eyebrow-pill"><Palette size={14} />PENERIMAAN TAMU</span><h2>Galeri Tema</h2><p>Pilih pengalaman visual untuk <strong>{selectedEvent.name}</strong>. Fungsi dan data buku tamu tetap sama.</p></div>
      <div className="theme-active-summary" aria-label={`Tema aktif: ${activeTheme.name}`}><span style={{ background: activeTheme.colors.accent }}><Check size={18} /></span><div><small>TEMA AKTIF</small><strong>{activeTheme.name}</strong><p>{activeTheme.tier === 'free' ? 'Free' : 'Premium'} · {activeTheme.category}</p></div></div>
    </section>

    {storedThemeId && storedThemeId !== activeTheme.id && <div className="theme-fallback-notice"><ShieldCheck size={18} /><div><strong>Fallback Free sedang digunakan</strong><p>Tema tersimpan memerlukan entitlement aktif atau tidak lagi tersedia. Pilihan tersimpan tidak dihapus.</p></div></div>}
    {!galleryEnabled && <div className="theme-fallback-notice"><LockKeyhole size={18} /><div><strong>Galeri dinonaktifkan Super Admin</strong><p>Tema aktif tetap berjalan, tetapi perubahan tema sedang tidak tersedia.</p></div></div>}

    <section className="theme-filter-bar" aria-label="Filter tema">
      <div className="theme-filter-label"><Filter size={17} /><span>Filter koleksi</span></div>
      <div className="theme-search"><SearchInput value={search} onChange={setSearch} placeholder="Cari nama tema..." /></div>
      <Select value={category} onChange={(event) => setCategory(event.target.value as ThemeCategory | 'Semua')} aria-label="Kategori tema"><option value="Semua">Semua kategori</option>{THEME_CATEGORIES.map((item) => <option key={item}>{item}</option>)}</Select>
      <div className="theme-tier-filter" aria-label="Tingkat tema">{(['all', 'free', 'premium'] as const).map((item) => <button type="button" key={item} className={tier === item ? 'active' : ''} aria-pressed={tier === item} onClick={() => setTier(item)}>{item === 'all' ? 'Semua' : item === 'free' ? 'Free' : <><Crown size={13} />Premium</>}</button>)}</div>
      <Badge>{filtered.length} tema</Badge>
    </section>

    <div className="theme-gallery-meta"><span><Sparkles size={14} />1 tema Free · 14 tema Premium</span><span>Preview, font, dan ornamen memakai aset lokal; tetap tersedia offline setelah aplikasi tersimpan.</span></div>
    {!canManageTheme && <div className="theme-fallback-notice"><LockKeyhole size={18} /><div><strong>Mode pratinjau petugas</strong><p>Hanya pemilik acara yang dapat mengganti tema. Tema efektif pemilik tetap ditampilkan.</p></div></div>}

    {filtered.length ? <section className="theme-card-grid" aria-label="Tema yang cocok untuk acara ini">{filtered.map((theme) => {
      const locked = theme.tier === 'premium' && !entitlement.premium;
      const active = activeTheme.id === theme.id;
      return <article className={`theme-card ${active ? 'theme-card--active' : ''}`} key={theme.id} data-theme-id={theme.id}>
        <button type="button" className="theme-card__preview" onClick={() => openPreview(theme)}><ThemePreview theme={theme} eventName={selectedEvent.name} compact />{locked && <span className="theme-lock"><LockKeyhole size={14} />Premium</span>}{active && <span className="theme-active-badge"><CheckCircle2 size={14} />Aktif</span>}</button>
        <div className="theme-card__body"><div><small>{theme.category}{theme.universal ? ' · Universal' : ''}</small><h3>{theme.name}</h3><p>{theme.tagline}</p></div><Badge tone={theme.tier === 'premium' ? 'gold' : 'green'}>{theme.tier === 'premium' ? <><Crown size={11} />Premium</> : 'Free'}</Badge></div>
        <footer><button type="button" onClick={() => openPreview(theme)}>Detail & preview<ChevronRight size={14} /></button><Button type="button" size="sm" variant={active ? 'secondary' : 'primary'} disabled={!galleryEnabled || !canManageTheme || active || locked} onClick={() => openPreview(theme)}>{active ? 'Sedang aktif' : locked ? <><LockKeyhole size={13} />Terkunci</> : 'Terapkan'}</Button></footer>
      </article>;
    })}</section> : <EmptyState icon={<Palette size={24} />} title="Tidak ada tema yang cocok" description="Coba kata kunci lain atau ubah filter. Tema yang tidak sesuai dengan jenis acara ini tetap disembunyikan." action={<Button variant="secondary" onClick={() => { setSearch(''); setTier('all'); setCategory(normalizeThemeCategory(selectedEvent.type)); }}>Reset filter</Button>} />}

    <Modal open={Boolean(previewTheme)} onClose={closePreview} title={confirmingApply ? 'Konfirmasi pergantian tema' : previewTheme?.name || 'Preview tema'} description={confirmingApply ? 'Periksa perubahan yang akan diterapkan pada acara ini.' : previewTheme ? `${previewTheme.category} · ${previewTheme.tier === 'premium' ? 'Premium' : 'Free'} — ${previewTheme.description}` : undefined} size="lg">
      {previewTheme && (confirmingApply ? <div className="theme-apply-confirmation">
        <div className="theme-apply-confirmation__icon"><ShieldCheck size={27} /></div>
        <div className="theme-apply-confirmation__content">
          <small>KONFIRMASI UNTUK ACARA INI</small>
          <h3>Gunakan {previewTheme.name}?</h3>
          <p>Tema ini akan digunakan pada <strong>{selectedEvent.name}</strong> ({selectedEvent.type}).</p>
          <div className="theme-apply-confirmation__summary"><span style={{ background: previewTheme.colors.accent }} aria-hidden="true" /><div><Badge tone={previewTheme.tier === 'premium' ? 'gold' : 'green'}>{previewTheme.tier === 'premium' ? 'Premium' : 'Free'}</Badge><strong>{previewTheme.name}</strong><small>{previewTheme.tagline}</small></div></div>
          <div className="theme-apply-confirmation__safety"><ShieldCheck size={20} /><div><strong>Data acara tetap aman</strong><p>Yang berubah hanya pilihan tema. Data tamu, profil acara, tanggal, lokasi, tautan publik, pengaturan check-in, dan kuota tidak diubah.</p></div></div>
          <div className="theme-apply-confirmation__actions"><Button type="button" variant="secondary" disabled={applying} onClick={() => setConfirmingApply(false)}>Kembali ke preview</Button><Button type="button" loading={applying} disabled={!galleryEnabled || !canManageTheme || (!isDemo && !isOnline)} onClick={() => void apply()}>Konfirmasi & terapkan</Button></div>
        </div>
      </div> : <div className="theme-detail" data-theme-id={previewTheme.id}>
        <div className="theme-detail__preview-column"><div className="theme-preview-tabs" role="tablist" aria-label="Jenis preview">{previewTabs.map((tab) => <button type="button" role="tab" id={`theme-preview-tab-${tab.id}`} aria-controls="theme-preview-panel" aria-selected={previewMode === tab.id} className={previewMode === tab.id ? 'active' : ''} key={tab.id} onClick={() => setPreviewMode(tab.id)}>{tab.id === 'signage' ? <QrCode size={15} /> : tab.id === 'checkin' ? <Smartphone size={15} /> : tab.id === 'success' ? <CheckCircle2 size={15} /> : <Palette size={15} />}{tab.label}</button>)}</div>
          <div className="theme-detail__stage" id="theme-preview-panel" role="tabpanel" aria-labelledby={`theme-preview-tab-${previewMode}`}><ThemePreview theme={previewTheme} eventName={selectedEvent.name} mode={previewMode} /></div>
        </div>
        <aside className="theme-detail__info">
          <div className="theme-detail__identity"><div><small>DETAIL TEMA</small><h3>{previewTheme.name}</h3></div><Badge tone={previewTheme.tier === 'premium' ? 'gold' : 'green'}>{previewTheme.tier === 'premium' ? <><Crown size={12} />Premium</> : 'Free'}</Badge></div>
          {activeTheme.id === previewTheme.id && <div className="theme-detail__active"><CheckCircle2 size={15} />Tema ini sedang aktif pada acara</div>}
          <dl className="theme-detail__specs">
            <div><dt>Cocok untuk</dt><dd>{previewTheme.universal ? 'Semua kategori acara' : previewTheme.category}<small>Acara ini: {selectedEvent.type}</small></dd></div>
            <div><dt>Ornamen</dt><dd>{motifLabels[previewTheme.motif]}</dd></div>
          </dl>
          <section className="theme-detail__colors" aria-label="Palet warna tema"><div className="theme-detail__section-heading"><div><small>PALET WARNA</small><h4>Warna tema</h4></div></div><div className="theme-color-grid">{colorRoles.map(({ key, label }) => <div className="theme-color-token" key={key}><span className="theme-color-token__swatch" role="img" style={{ backgroundColor: previewTheme.colors[key] }} aria-label={`${label} ${previewTheme.colors[key]}`} /><span>{label}<small>{previewTheme.colors[key].toUpperCase()}</small></span></div>)}</div></section>
          <section className="theme-detail__typography"><div className="theme-detail__section-heading"><div><small>TIPOGRAFI</small><h4>Judul & isi</h4></div></div><div className="theme-type-samples"><div><small>JUDUL · DM SERIF DISPLAY</small><strong>Selamat datang</strong></div><div><small>ISI · PLUS JAKARTA SANS</small><span>Form tamu yang nyaman dibaca</span></div></div></section>
          <section className="theme-personalization"><div><small>FITUR TEMA</small><h3>Detail tampilannya</h3></div><ul>{previewTheme.personalizations.map((item) => <li key={item}><Check size={14} />{item}</li>)}</ul></section>
          <div className="theme-detail__footer"><div>{previewTheme.tier === 'premium' && !entitlement.premium ? <><Crown size={18} /><span><strong>Preview tersedia tanpa membeli</strong><small>{isDemo ? 'Pemulihan pembelian tersedia setelah masuk ke akun pemilik.' : 'Tema Premium perlu entitlement akun aktif untuk diterapkan.'}</small></span></> : <><ShieldCheck size={18} /><span><strong>{canManageTheme ? 'Perubahan hanya untuk tampilan' : 'Mode pratinjau petugas'}</strong><small>{canManageTheme ? isDemo ? 'Tema Free diterapkan pada data demo lokal.' : 'Server memvalidasi akses sebelum tema disimpan.' : 'Hanya pemilik acara yang dapat menerapkan tema.'}</small></span></>}</div>
            {previewTheme.tier === 'premium' && !entitlement.premium
              ? <Button type="button" variant="secondary" icon={<RefreshCw size={15} />} loading={restoringPurchases} disabled={isDemo || !isOnline || !canManageTheme || restoringPurchases} onClick={() => void restorePurchases()}>{isDemo ? 'Tidak tersedia di demo' : !isOnline ? 'Pulihkan saat online' : 'Pulihkan pembelian'}</Button>
              : <Button type="button" loading={applying} disabled={!galleryEnabled || !canManageTheme || activeTheme.id === previewTheme.id || (!isDemo && !isOnline)} onClick={requestApply}>{activeTheme.id === previewTheme.id ? 'Sedang aktif' : !galleryEnabled ? 'Galeri dinonaktifkan' : !canManageTheme ? 'Hanya pemilik acara' : !isDemo && !isOnline ? 'Perlu koneksi' : 'Terapkan tema'}</Button>}
          </div>
        </aside>
      </div>)}
    </Modal>
  </div>;
}
