import { Activity, AlertTriangle, ArrowLeft, BarChart3, Bell, Bug, CalendarDays, CheckCircle2, ChevronDown, ChevronRight, CircleGauge, Cloud, Database, ExternalLink, Flag, KeyRound, LayoutDashboard, LockKeyhole, LogOut, Menu, MoreHorizontal, RefreshCw, Search, Server, Settings, ShieldCheck, Sparkles, Trash2, Users, UsersRound, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar, Badge, Button, Field, Input, Modal, SearchInput, Select } from '../components/UI';
import { useApp } from '../context/AppContext';
import { formatDate } from '../lib/format';
import { supabase } from '../lib/supabase';
import { stopPlatformPreview } from '../lib/platform-access';
import { AccountPurgeModal, PlatformEventsPanel } from '../components/PlatformDeletion';
import PaymentSettings from '../components/PaymentSettings';

const demoUsers = [
  { id: 'u-01', name: 'Rani Putri', email: 'rani@example.com', events: 3, entries: 48, status: 'active', plan: 'Free', planCode: 'free', joined: '2026-09-14' },
  { id: 'u-02', name: 'Dimas Prakoso', email: 'dimas@example.com', events: 2, entries: 126, status: 'active', plan: 'Premium', planCode: 'premium', joined: '2026-10-02' },
  { id: 'u-03', name: 'Siti Nurhaliza', email: 'siti@example.com', events: 5, entries: 342, status: 'active', plan: 'Free', planCode: 'free', joined: '2026-08-21' },
  { id: 'u-04', name: 'Ahmad Fauzi', email: 'ahmad@example.com', events: 1, entries: 17, status: 'active', plan: 'Free', planCode: 'free', joined: '2026-11-18' },
  { id: 'u-05', name: 'Nina Kurnia', email: 'nina@example.com', events: 4, entries: 208, status: 'suspended', plan: 'Free', planCode: 'free', joined: '2026-07-11' },
];
type PlatformAccount = typeof demoUsers[number] & { isPlatformAdmin?: boolean; purgeAfter?: string; deletionStatus?: string; subscriptionStatus?: string; currentPeriodEndsAt?: string | null };
interface FeatureFlag { feature_key: string; enabled: boolean; description: string; updated_at: string }
interface ErrorReport {
  fingerprint: string; error_name: string; message: string; stack?: string; route: string;
  platform: string; source: string; app_version: string; occurrences: number; status: 'open' | 'resolved';
  last_seen_at: string; github_issue_number?: number; github_issue_url?: string; github_sync_status: string;
}

const featureLabels: Record<string, { title: string; detail: string }> = {
  theme_gallery: { title: 'Galeri tema', detail: 'Izinkan pemilik memilih tema acara.' },
  premium_themes: { title: 'Tema Premium', detail: 'Master switch entitlement tema berbayar.' },
  guest_export: { title: 'Ekspor tamu', detail: 'Pemilik atau petugas dengan izin ekspor.' },
  team_management: { title: 'Pengelolaan tim', detail: 'Undangan dan perubahan petugas.' },
  event_creation: { title: 'Pembuatan acara', detail: 'Pembuatan acara baru oleh pemilik aktif.' },
  guest_sync: { title: 'Sinkronisasi petugas', detail: 'Insert catatan staf tetap melalui RLS.' },
  public_submissions: { title: 'Form publik', detail: 'Input mandiri tamu melalui Worker.' },
  error_reporting: { title: 'Diagnostik error', detail: 'Penerimaan laporan yang sudah disanitasi.' },
};

const adminNav = [
  { id: 'overview', label: 'Ringkasan platform', icon: LayoutDashboard },
  { id: 'users', label: 'Pengguna & paket', icon: UsersRound },
  { id: 'events', label: 'Acara pengguna', icon: CalendarDays },
  { id: 'errors', label: 'Error & issue', icon: Bug },
  { id: 'reports', label: 'Laporan penyalahgunaan', icon: Flag, count: 3 },
  { id: 'settings', label: 'Fitur & konfigurasi', icon: Settings },
  { id: 'health', label: 'Status sistem', icon: Activity },
];

export default function PlatformAdmin() {
  const { isDemo, user, logout, notify } = useApp();
  const [tab, setTab] = useState('overview');
  const [search, setSearch] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [platformUsers, setPlatformUsers] = useState<PlatformAccount[]>(isDemo ? demoUsers : []);
  const [features, setFeatures] = useState<FeatureFlag[]>(isDemo ? Object.entries(featureLabels).map(([key, value]) => ({ feature_key: `feature:${key}`, enabled: true, description: value.detail, updated_at: new Date().toISOString() })) : []);
  const [errorReports, setErrorReports] = useState<ErrorReport[]>(isDemo ? [{ fingerprint: 'demo-native-preview', error_name: 'ExampleError', message: 'Contoh laporan yang sudah disanitasi.', route: '/app', platform: 'android', source: 'react-boundary', app_version: '1.0.0', occurrences: 2, status: 'open', last_seen_at: new Date().toISOString(), github_sync_status: 'not_configured' }] : []);
  const [overview, setOverview] = useState<{ users: number; active_events: number; entries_this_month: number; attendees_this_month: number } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [accountAction, setAccountAction] = useState<PlatformAccount | null>(null);
  const [purgeAccountAction, setPurgeAccountAction] = useState<PlatformAccount | null>(null);
  const [entitlementAction, setEntitlementAction] = useState<PlatformAccount | null>(null);
  const [accountActionBusy, setAccountActionBusy] = useState(false);
  const [featureBusy, setFeatureBusy] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (isDemo || !supabase) return;
    void Promise.all([
      supabase.rpc('get_platform_overview'),
      supabase.rpc('list_platform_users', { p_limit: 100, p_offset: 0 }),
      supabase.rpc('list_platform_feature_flags'),
      supabase.rpc('list_error_reports', { p_limit: 100 }),
    ]).then(([summary, list, flags, errors]) => {
      const failures = [summary.error, list.error, flags.error, errors.error].filter(Boolean);
      setLoadError(failures[0]?.message || '');
      if (!summary.error) setOverview(summary.data);
      if (!list.error) setPlatformUsers((list.data || []).map((row: any) => ({
        id: row.id, name: row.full_name || `Pengguna ${row.id.slice(0, 8)}`, email: `ID ${row.id.slice(0, 13)}…`,
        events: Number(row.event_count), entries: Number(row.guest_entry_count), status: row.account_status,
        isPlatformAdmin: row.is_platform_admin,
        plan: row.plan_code === 'premium' ? 'Premium' : row.plan_code === 'pro' ? 'Pro' : 'Free', planCode: row.plan_code || 'free', joined: row.created_at,
        subscriptionStatus: row.subscription_status, currentPeriodEndsAt: row.current_period_ends_at,
        purgeAfter: row.purge_after, deletionStatus: row.deletion_status,
      })));
      if (!flags.error) setFeatures(flags.data || []);
      if (!errors.error) setErrorReports(errors.data || []);
    }).catch((error) => setLoadError(error instanceof Error ? error.message : 'Data platform tidak dapat dimuat.'));
  }, [isDemo, refreshKey]);

  const filteredUsers = useMemo(() => platformUsers.filter((item) => `${item.name} ${item.email}`.toLowerCase().includes(search.toLowerCase())), [search, platformUsers]);
  const action = (message: string) => setNotice(message);
  const refresh = () => setRefreshKey((value) => value + 1);
  const doLogout = async () => {
    try { await logout(); navigate('/login'); }
    catch (error) { notify('Logout ditunda', error instanceof Error ? error.message : 'Sinkronkan perubahan dahulu.', 'error'); }
  };
  const exitPreview = () => {
    stopPlatformPreview();
    navigate('/app', { replace: true });
  };
  const changeAccountStatus = async () => {
    if (!accountAction || !supabase) return;
    setAccountActionBusy(true);
    try {
      const nextStatus = accountAction.status === 'active' ? 'suspended' : 'active';
      const { error } = await supabase.rpc('set_platform_account_status', { p_user_id: accountAction.id, p_status: nextStatus });
      if (error) throw error;
      action(nextStatus === 'suspended' ? 'Akun dinonaktifkan. Purge dijadwalkan sekitar 30 hari.' : 'Akun dipulihkan dan jadwal penghapusan dibatalkan.');
      setAccountAction(null); refresh();
    } catch (error) { notify('Status akun tidak diubah', error instanceof Error ? error.message : 'Periksa kembali status lifecycle akun.', 'error'); }
    finally { setAccountActionBusy(false); }
  };
  const toggleFeature = async (flag: FeatureFlag) => {
    const key = flag.feature_key.replace(/^feature:/, '');
    if (isDemo) { setFeatures((items) => items.map((item) => item.feature_key === flag.feature_key ? { ...item, enabled: !item.enabled } : item)); action(`Perubahan ${key} hanya pratinjau lokal.`); return; }
    if (!supabase) return;
    setFeatureBusy(key);
    try {
      const { error } = await supabase.rpc('set_platform_feature', { p_feature: key, p_enabled: !flag.enabled });
      if (error) throw error;
      setFeatures((items) => items.map((item) => item.feature_key === flag.feature_key ? { ...item, enabled: !item.enabled } : item));
      action(`Fitur ${featureLabels[key]?.title || key} ${!flag.enabled ? 'diaktifkan' : 'dinonaktifkan'} dan dicatat di audit.`);
    } catch (error) { notify('Fitur tidak diubah', error instanceof Error ? error.message : 'RPC admin menolak perubahan.', 'error'); }
    finally { setFeatureBusy(''); }
  };
  const changeErrorState = async (report: ErrorReport) => {
    const next = report.status === 'open' ? 'resolved' : 'open';
    if (isDemo) { setErrorReports((items) => items.map((item) => item.fingerprint === report.fingerprint ? { ...item, status: next } : item)); return; }
    if (!supabase) return;
    const { error } = await supabase.rpc('set_error_report_state', { p_fingerprint: report.fingerprint, p_status: next });
    if (error) notify('Status error tidak diubah', error.message, 'error');
    else { setErrorReports((items) => items.map((item) => item.fingerprint === report.fingerprint ? { ...item, status: next } : item)); action(`Laporan ditandai ${next === 'resolved' ? 'selesai' : 'terbuka kembali'}.`); }
  };

  return <div className="platform-shell">
    {sidebarOpen && <button className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
    <aside className={`platform-sidebar ${sidebarOpen ? 'sidebar--open' : ''}`}><div className="platform-sidebar__brand"><div className="platform-brand"><span><ShieldCheck size={22} /></span><div><strong>BukuTamu</strong><small>CONTROL CENTER</small></div></div><Badge tone="gold">SUPER ADMIN</Badge><button aria-label="Tutup navigasi admin" onClick={() => setSidebarOpen(false)}><X size={19} /></button></div><div className="platform-workspace"><span><ShieldCheck size={20} /></span><div><small>AREA KHUSUS</small><strong>Operasional Platform</strong></div><ChevronDown size={15} /></div><nav><span className="nav-label">PENGELOLAAN</span>{adminNav.map(({ id, label, icon: Icon, count }) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => { setTab(id); setSidebarOpen(false); }}><Icon size={18} /><span>{label}</span>{id === 'errors' && errorReports.filter((item) => item.status === 'open').length > 0 && <i>{errorReports.filter((item) => item.status === 'open').length}</i>}{isDemo && count && <i>{count}</i>}</button>)}</nav><div className="platform-sidebar__security"><LockKeyhole size={19} /><div><strong>{isDemo ? 'Pratinjau tanpa akses production' : 'Akses terverifikasi server'}</strong><p>{isDemo ? 'Hanya data contoh pada mode admin yang terpisah.' : 'Sesi dan RPC terverifikasi dengan hak admin di server.'}</p></div></div><div className="platform-admin-user"><Avatar name="Admin Platform" /><div><strong>{isDemo ? 'Admin Pratinjau' : user?.name}</strong><span>Super Admin</span></div><button onClick={() => void doLogout()}><LogOut size={17} /></button></div></aside>
    <main className="platform-main"><header className="platform-topbar"><div><button className="mobile-menu" onClick={() => setSidebarOpen(true)}><Menu size={21} /></button><span className="platform-breadcrumb">Platform <ChevronRight size={13} /> <strong>{adminNav.find((item) => item.id === tab)?.label}</strong></span></div><div>{isDemo && <Badge tone="gold"><Sparkles size={12} />DATA DEMO</Badge>}<button className="icon-button" aria-label="Cari pengguna" onClick={() => setTab('users')}><Search size={18} /></button><button className="icon-button notification-button" aria-label="Error dan issue" onClick={() => setTab('errors')}><Bell size={18} />{errorReports.some((item) => item.status === 'open') && <i />}</button>{isDemo && <button className="button button--secondary button--sm platform-exit" aria-label="Keluar dari pratinjau Super Admin" title="Keluar dari pratinjau Super Admin" onClick={exitPreview}><ArrowLeft size={15} /><span>Keluar preview admin</span></button>}</div></header>
      <div className="platform-content"><div className="admin-context-banner"><ShieldCheck size={20} /><div><strong>Control Center Super Admin</strong><span>Area operasional platform global — bukan dashboard acara pengguna.</span></div><Badge tone="blue">MODE ADMIN</Badge></div>{isDemo && <div className="admin-demo-banner"><Sparkles size={16} /><span>Pratinjau admin terpisah dengan data contoh. Keluar dari preview untuk kembali ke ruang pengguna; tidak ada tindakan pada pengguna nyata.</span></div>}{loadError && <div className="admin-demo-banner"><AlertTriangle size={16} /><span>Sebagian data gagal dimuat: {loadError}</span><button onClick={refresh}><RefreshCw size={14} /></button></div>}{notice && <div className="admin-action-notice"><CheckCircle2 size={16} />{notice}<button onClick={() => setNotice('')}><X size={14} /></button></div>}
        {tab === 'overview' && <><section className="admin-heading"><div><p>PLATFORM OVERVIEW</p><h1>Selamat datang, Admin.</h1><span>Pantau kesehatan, entitlement, dan aktivitas platform BukuTamu.</span></div><span className="system-operational"><i />{isDemo ? 'Semua sistem operasional (demo)' : 'Health check belum dijalankan'}</span></section><section className="admin-kpis"><AdminKpi icon={UsersRound} label="Total pengguna" value={isDemo ? '1.248' : overview ? String(overview.users) : '—'} note={isDemo ? '+84 bulan ini' : 'Data agregat via RPC admin'} color="green" /><AdminKpi icon={CircleGauge} label="Acara aktif" value={isDemo ? '386' : overview ? String(overview.active_events) : '—'} note={isDemo ? '30,9% dari total acara' : 'Status aktif saat ini'} color="blue" /><AdminKpi icon={BarChart3} label="Entri bulan ini" value={isDemo ? '24.891' : overview ? String(overview.entries_this_month) : '—'} note={isDemo ? '18.642 orang hadir' : overview ? `${overview.attendees_this_month} orang hadir` : 'Belum dimuat'} color="gold" /><AdminKpi icon={Bug} label="Error terbuka" value={String(errorReports.filter((item) => item.status === 'open').length)} note={isDemo ? 'Data contoh' : 'Fingerprint terdeduplikasi'} color="red" /></section><section className="admin-overview-grid"><article className="admin-panel admin-growth"><header><div><h3>Pengelolaan fitur</h3><p>Feature flag divalidasi backend</p></div><Button size="sm" variant="secondary" onClick={() => setTab('settings')}>Buka konfigurasi</Button></header><div className="admin-feature-summary">{features.slice(0, 6).map((flag) => <div key={flag.feature_key}><span>{featureLabels[flag.feature_key.replace(/^feature:/, '')]?.title || flag.feature_key}</span><Badge tone={flag.enabled ? 'green' : 'neutral'}>{flag.enabled ? 'Aktif' : 'Nonaktif'}</Badge></div>)}</div></article><article className="admin-panel system-health-card"><header><div><h3>Kesehatan sistem</h3><p>Status layanan saat ini</p></div><Activity size={19} /></header><HealthRow icon={Database} name="Supabase PostgreSQL" value={isDemo ? 'Operasional' : 'Belum diperiksa'} latency={isDemo ? '42 ms' : '—'} /><HealthRow icon={ShieldCheck} name="Supabase Auth" value={isDemo ? 'Operasional' : 'Belum diperiksa'} latency={isDemo ? '68 ms' : '—'} /><HealthRow icon={Cloud} name="Cloudflare Workers" value={isDemo ? 'Operasional' : 'Belum diperiksa'} latency={isDemo ? '31 ms' : '—'} /><HealthRow icon={Server} name="Penyimpanan file" value={isDemo ? 'Operasional' : 'Belum diperiksa'} latency={isDemo ? '54 ms' : '—'} /><footer>{isDemo ? 'Terakhir diperiksa: baru saja (demo)' : 'Health check produksi belum dijalankan'}<span>·</span><button onClick={() => setTab('health')}>Lihat status</button></footer></article></section><section className="admin-panel admin-recent-users"><header><div><h3>Pengguna terbaru</h3><p>Pendaftaran akun pada platform</p></div><button onClick={() => setTab('users')}>Lihat semua pengguna<ChevronRight size={15} /></button></header><UserTable users={platformUsers.slice(0, 4)} currentUserId={user?.id} onLifecycle={(account) => isDemo ? action('Aksi lifecycle hanya tersedia pada backend produksi.') : setAccountAction(account)} onPurge={setPurgeAccountAction} onEntitlement={setEntitlementAction} /></section></>}
        {tab === 'users' && <><AdminPageHeading eyebrow="MANAJEMEN AKUN & ENTITLEMENT" title="Pengguna dan paket" description="Kelola Free/Pro/Premium, masa aktif, dan lifecycle tanpa impersonasi pelanggan." action={<Button variant="secondary" icon={<RefreshCw size={16} />} onClick={refresh}>Muat ulang</Button>} /><div className="admin-toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Cari nama atau ID pengguna..." /><Badge>{filteredUsers.length} akun ditampilkan</Badge></div><section className="admin-panel"><UserTable users={filteredUsers} currentUserId={user?.id} onLifecycle={(account) => isDemo ? action('Aksi lifecycle hanya tersedia pada backend produksi.') : setAccountAction(account)} onPurge={setPurgeAccountAction} onEntitlement={setEntitlementAction} /></section></>}
        {tab === 'events' && <PlatformEventsPanel isDemo={isDemo} onNotice={action} />}
        {tab === 'errors' && <><AdminPageHeading eyebrow="DIAGNOSTIK & GITHUB" title="Error aplikasi" description="Laporan disanitasi, dideduplikasi, dan tidak memuat payload tamu." action={<Button variant="secondary" icon={<RefreshCw size={16} />} onClick={refresh}>Muat ulang</Button>} /><div className="admin-error-disclosure"><ShieldCheck size={18} /><span>Issue dibuat hanya jika token GitHub backend tersedia. Tidak ada klaim auto-fix; setiap issue tetap memerlukan peninjauan developer.</span></div><div className="admin-error-list">{!errorReports.length && <div className="admin-not-tested"><CheckCircle2 size={20} /><div><strong>Belum ada laporan error</strong><p>Tidak ada laporan produksi yang tersimpan.</p></div></div>}{errorReports.map((report) => <article className="admin-panel admin-error-card" key={report.fingerprint}><header><div><Badge tone={report.status === 'open' ? 'red' : 'green'}>{report.status === 'open' ? 'Terbuka' : 'Selesai'}</Badge><Badge>{report.platform}</Badge><span>{report.occurrences} kejadian</span></div><code>{report.fingerprint.slice(0, 12)}</code></header><h3>{report.error_name}</h3><p>{report.message}</p><div className="admin-error-meta"><span>Rute <code>{report.route}</code></span><span>Sumber {report.source}</span><span>Versi {report.app_version}</span><span>Terakhir {formatDate(report.last_seen_at, { dateStyle: 'medium', timeStyle: 'short' })}</span></div>{report.stack && <details><summary>Stack yang sudah disanitasi</summary><pre>{report.stack}</pre></details>}<footer><Button size="sm" variant="secondary" onClick={() => void changeErrorState(report)}>{report.status === 'open' ? 'Tandai selesai' : 'Buka kembali'}</Button>{report.github_issue_url ? <a className="button button--ghost button--sm" href={report.github_issue_url} target="_blank" rel="noreferrer">Issue #{report.github_issue_number}<ExternalLink size={14} /></a> : <Badge tone={report.github_sync_status === 'failed' ? 'red' : 'neutral'}>GitHub: {githubStatusLabel(report.github_sync_status)}</Badge>}</footer></article>)}</div></>}
        {tab === 'reports' && <><AdminPageHeading eyebrow="MODERASI" title="Laporan penyalahgunaan" description="Antrean moderasi terpisah dari diagnostik teknis." />{!isDemo && <div className="admin-not-tested"><AlertTriangle size={20} /><div><strong>Antrean moderasi belum terhubung</strong><p>Tabel laporan penyalahgunaan dan workflow peninjauan belum diterapkan.</p></div></div>}<div className="abuse-grid">{isDemo && [{ title: 'Spam pada form publik', event: 'Acara Khitanan Ahmad', severity: 'Tinggi', id: 'RP-1042' }, { title: 'Dugaan tautan berbahaya', event: 'Syukuran Keluarga Wijaya', severity: 'Sedang', id: 'RP-1041' }].map((report) => <article className="admin-panel abuse-card" key={report.id}><div><Badge tone={report.severity === 'Tinggi' ? 'red' : 'gold'}>{report.severity}</Badge><span>{report.id}</span></div><h3>{report.title}</h3><p>{report.event}</p><footer><Button size="sm" variant="secondary" onClick={() => action(`${report.id} dibuka dalam mode pratinjau.`)}>Tinjau laporan</Button><button><MoreHorizontal size={18} /></button></footer></article>)}</div></>}
        {tab === 'settings' && <><AdminPageHeading eyebrow="FITUR & KEAMANAN" title="Konfigurasi platform" description="Flag dan konfigurasi pembayaran divalidasi backend; secret tidak pernah masuk browser." action={<Button icon={<KeyRound size={16} />} onClick={() => isDemo ? action('Penggantian password hanya tersedia dengan sesi produksi.') : setPasswordOpen(true)}>Ganti password admin</Button>} /><section className="admin-panel admin-settings-list">{features.map((flag) => { const key = flag.feature_key.replace(/^feature:/, ''); return <div key={flag.feature_key}><span className="stat-icon stat-icon--green"><Settings size={19} /></span><div><strong>{featureLabels[key]?.title || key}</strong><p>{featureLabels[key]?.detail || flag.description}</p></div><Badge tone={flag.enabled ? 'green' : 'neutral'}>{flag.enabled ? 'Aktif' : 'Nonaktif'}</Badge><Button size="sm" variant="ghost" loading={featureBusy === key} onClick={() => void toggleFeature(flag)}>{flag.enabled ? 'Nonaktifkan' : 'Aktifkan'}</Button></div>; })}</section><PaymentSettings isDemo={isDemo} onSaved={action} /><div className="admin-not-tested"><AlertTriangle size={20} /><div><strong>Aktivasi Premium tetap berbasis bukti server</strong><p>Receipt Trakteer masuk antrean pencocokan dan tidak otomatis mengubah entitlement. Checkout Xendit, Midtrans, dan Play Billing belum diaktifkan.</p></div></div></>}
        {tab === 'health' && <><AdminPageHeading eyebrow="OBSERVABILITY" title="Status sistem" description="Pantau ketersediaan komponen utama tanpa membuka data pelanggan." /><section className="admin-panel system-health-card system-health-card--full"><HealthRow icon={Database} name="Supabase PostgreSQL" value={isDemo ? 'Operasional' : 'Belum diperiksa'} latency={isDemo ? '42 ms' : '—'} /><HealthRow icon={ShieldCheck} name="Supabase Auth & RLS" value={isDemo ? 'Operasional' : 'Belum diperiksa'} latency={isDemo ? '68 ms' : '—'} /><HealthRow icon={Cloud} name="Cloudflare Public API" value={isDemo ? 'Operasional' : 'Belum diperiksa'} latency={isDemo ? '31 ms' : '—'} /><HealthRow icon={Server} name="Cloudflare R2" value={isDemo ? 'Operasional' : 'Belum diperiksa'} latency={isDemo ? '54 ms' : '—'} /></section><div className="admin-not-tested"><AlertTriangle size={20} /><div><strong>{isDemo ? 'Status di atas merupakan data demo' : 'Health check produksi belum terhubung'}</strong><p>Status produksi NOT TESTED sampai Worker dan Supabase benar-benar dikonfigurasi serta diperiksa.</p></div></div></>}
      </div>
    </main>
    <Modal open={Boolean(accountAction)} onClose={() => { if (!accountActionBusy) setAccountAction(null); }} title={accountAction?.status === 'active' ? 'Nonaktifkan akun?' : 'Pulihkan akun?'} description={accountAction?.status === 'active' ? 'Akses tenant diblokir dan purge permanen dijadwalkan 30 hari.' : 'Pemulihan hanya dapat dilakukan sebelum job purge diklaim Worker.'}><div className="admin-not-tested"><AlertTriangle size={19} /><div><strong>{accountAction?.name}</strong><p>{accountAction?.status === 'active' ? 'Data Supabase dan object cloud akun akan dihapus setelah masa tenggang. Sinkronkan outbox terlebih dahulu.' : 'Status lifecycle akan diverifikasi kembali oleh server.'}</p></div></div><div className="modal-actions"><Button variant="secondary" onClick={() => setAccountAction(null)}>Batal</Button><Button variant={accountAction?.status === 'active' ? 'danger' : 'primary'} loading={accountActionBusy} onClick={() => void changeAccountStatus()}>{accountAction?.status === 'active' ? 'Nonaktifkan & jadwalkan' : 'Pulihkan akun'}</Button></div></Modal>
    <AccountPurgeModal account={purgeAccountAction} isDemo={isDemo} onClose={() => setPurgeAccountAction(null)} onCompleted={(message) => { setPurgeAccountAction(null); refresh(); action(message); }} />
    <EntitlementModal account={entitlementAction} isDemo={isDemo} onClose={() => setEntitlementAction(null)} onSaved={() => { setEntitlementAction(null); refresh(); action('Entitlement diperbarui dan dicatat di audit backend.'); }} />
    <PasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} onSaved={() => { setPasswordOpen(false); action('Password Supabase Auth berhasil diganti. Sesi lain mungkin perlu masuk kembali.'); }} />
  </div>;
}

function EntitlementModal({ account, isDemo, onClose, onSaved }: { account: PlatformAccount | null; isDemo: boolean; onClose: () => void; onSaved: () => void }) {
  const [plan, setPlan] = useState('free');
  const [status, setStatus] = useState('active');
  const [endsAt, setEndsAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setPlan(account?.planCode || 'free'); setStatus(account?.subscriptionStatus || 'active'); setEndsAt(account?.currentPeriodEndsAt ? account.currentPeriodEndsAt.slice(0, 10) : ''); setError(''); }, [account]);
  const save = async () => {
    if (isDemo) { onClose(); return; }
    if (!account || !supabase) return;
    setBusy(true); setError('');
    try {
      const periodEnd = endsAt ? new Date(`${endsAt}T23:59:59`).toISOString() : null;
      const { error: rpcError } = await supabase.rpc('set_account_entitlement', { p_user_id: account.id, p_plan_code: plan, p_status: status, p_current_period_ends_at: periodEnd });
      if (rpcError) throw rpcError;
      onSaved();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Entitlement tidak dapat disimpan.'); }
    finally { setBusy(false); }
  };
  return <Modal open={Boolean(account)} onClose={() => { if (!busy) onClose(); }} title="Kelola entitlement" description={account?.name}><div className="form-stack"><Field label="Paket"><Select value={plan} onChange={(event) => setPlan(event.target.value)}><option value="free">Free</option><option value="pro">Pro</option><option value="premium">Premium</option></Select></Field><Field label="Status langganan"><Select value={status} onChange={(event) => setStatus(event.target.value)}><option value="active">Aktif</option><option value="trialing">Trial</option><option value="past_due">Past due</option><option value="cancelled">Dibatalkan</option></Select></Field><Field label="Akhir masa aktif" hint="Kosongkan untuk tanpa batas; entitlement tetap divalidasi server"><Input type="date" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} /></Field>{error && <p className="form-error">{error}</p>}<p className="field__hint">Perubahan paket tidak menghapus acara atau tamu. Preferensi tema Premium dipertahankan sebagai pilihan, tetapi resolver kembali ke Free bila hak berakhir.</p><div className="modal-actions"><Button variant="secondary" onClick={onClose}>Batal</Button><Button loading={busy} onClick={() => void save()}>Simpan entitlement</Button></div></div></Modal>;
}

function PasswordModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (!open) { setPassword(''); setConfirmation(''); setError(''); } }, [open]);
  const save = async () => {
    if (!supabase) return;
    if (password.length < 12) { setError('Gunakan minimal 12 karakter.'); return; }
    if (password !== confirmation) { setError('Konfirmasi password tidak sama.'); return; }
    setBusy(true); setError('');
    try {
      const { error: authError } = await supabase.auth.updateUser({ password });
      if (authError) throw authError;
      setPassword(''); setConfirmation(''); onSaved();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Password tidak dapat diganti.'); }
    finally { setBusy(false); }
  };
  return <Modal open={open} onClose={() => { if (!busy) onClose(); }} title="Ganti password Super Admin" description="Password dikirim langsung ke Supabase Auth dan tidak disimpan di database aplikasi atau log."><div className="form-stack"><Field label="Password baru" required><Input type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={12} /></Field><Field label="Ulangi password baru" required error={error}><Input type="password" autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} minLength={12} /></Field><div className="modal-actions"><Button variant="secondary" onClick={onClose}>Batal</Button><Button loading={busy} onClick={() => void save()}>Ganti password</Button></div></div></Modal>;
}

function githubStatusLabel(status: string) {
  return ({ pending: 'menunggu', linked: 'terhubung', failed: 'gagal', not_configured: 'belum dikonfigurasi' } as Record<string, string>)[status] || status;
}
function AdminKpi({ icon: Icon, label, value, note, color }: { icon: typeof Users; label: string; value: string; note: string; color: string }) { return <article><span className={`stat-icon stat-icon--${color}`}><Icon size={21} /></span><div><p>{label}</p><strong>{value}</strong><small>{note}</small></div><MoreHorizontal size={17} /></article>; }
function AdminPageHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) { return <section className="admin-heading"><div><p>{eyebrow}</p><h1>{title}</h1><span>{description}</span></div>{action}</section>; }
function HealthRow({ icon: Icon, name, value, latency }: { icon: typeof Database; name: string; value: string; latency: string }) { const operational = value === 'Operasional'; return <div className="health-row"><span><Icon size={18} /></span><div><strong>{name}</strong><small><i className={operational ? '' : 'unknown'} />{value}</small></div><Badge>{latency}</Badge>{operational ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}</div>; }
function UserTable({ users, currentUserId, onLifecycle, onPurge, onEntitlement }: {
  users: PlatformAccount[];
  currentUserId?: string;
  onLifecycle: (account: PlatformAccount) => void;
  onPurge: (account: PlatformAccount) => void;
  onEntitlement: (account: PlatformAccount) => void;
}) {
  return <div className="table-wrap"><table className="data-table admin-user-table"><thead><tr><th>PENGGUNA</th><th>ACARA</th><th>ENTRI TAMU</th><th>PAKET</th><th>BERGABUNG</th><th>STATUS</th><th>AKSI</th></tr></thead><tbody>{users.map((item) => {
    const purgeStarted = ['processing', 'failed', 'completed'].includes(item.deletionStatus || '')
      || (item.deletionStatus === 'scheduled' && Boolean(item.purgeAfter) && new Date(item.purgeAfter!).getTime() <= Date.now());
    const protectedAccount = item.isPlatformAdmin || item.id === currentUserId;
    const purgeDisabled = protectedAccount || purgeStarted;
    const purgeTitle = item.id === currentUserId ? 'Anda tidak dapat menghapus akun sendiri'
      : item.isPlatformAdmin ? 'Super Admin memerlukan offboarding manual'
        : purgeStarted ? 'Purge sudah dimulai atau sedang menunggu retry' : 'Hapus pengguna dan seluruh datanya secara permanen';
    return <tr key={item.id}><td><div className="guest-cell"><Avatar name={item.name} /><div><strong>{item.name}</strong><small>{item.email}</small></div></div></td><td>{item.events} acara</td><td>{item.entries} entri</td><td><button className="admin-plan-button" onClick={() => onEntitlement(item)}><Badge tone={item.planCode === 'premium' ? 'gold' : 'neutral'}>{item.plan}</Badge><small>{item.currentPeriodEndsAt ? `s.d. ${formatDate(item.currentPeriodEndsAt, { day: 'numeric', month: 'short', year: 'numeric' })}` : 'Kelola masa aktif'}</small></button></td><td>{formatDate(item.joined, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td><Badge tone={item.status === 'active' ? 'green' : 'red'} dot>{item.status === 'active' ? 'Aktif' : 'Ditangguhkan'}</Badge>{item.isPlatformAdmin && <small>Super Admin</small>}{item.purgeAfter && <small>Purge {formatDate(item.purgeAfter, { day: 'numeric', month: 'short', year: 'numeric' })}</small>}</td><td><div className="admin-row-actions"><button className="row-action" title={item.status === 'active' ? 'Nonaktifkan akun' : 'Pulihkan akun'} aria-label={`${item.status === 'active' ? 'Nonaktifkan' : 'Pulihkan'} ${item.name}`} disabled={purgeStarted} onClick={() => onLifecycle(item)}>{item.status === 'active' ? <LockKeyhole size={17} /> : <CheckCircle2 size={17} />}</button><button className="admin-delete-button" title={purgeTitle} aria-label={`Hapus pengguna ${item.name}`} disabled={purgeDisabled} onClick={() => onPurge(item)}><Trash2 size={15} /><span>Hapus</span></button></div></td></tr>;
  })}</tbody></table></div>;
}
