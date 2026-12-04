import { BarChart3, Bell, BookOpenCheck, CalendarDays, CheckCircle2, ChevronDown, ChevronRight, CloudOff, Command, ExternalLink, LayoutDashboard, LoaderCircle, LogOut, Menu, Palette, Plus, RefreshCw, Search, Settings, Sparkles, UsersRound, Wifi, X } from '../icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { GuestFormModal } from './EventModals';
import { Logo } from './Logo';
import { Avatar, Badge, Button, Modal } from './UI';

const mainNav = [
  { to: '/app', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/app/events', label: 'Acara saya', icon: CalendarDays },
  { to: '/app/guests', label: 'Buku tamu', icon: BookOpenCheck },
  { to: '/app/reports', label: 'Laporan', icon: BarChart3 },
];
const androidBottomNav = [
  { to: '/app', label: 'Beranda', icon: LayoutDashboard, end: true },
  { to: '/app/events', label: 'Acara', icon: CalendarDays },
  { to: '/app/guests', label: 'Tamu', icon: BookOpenCheck },
  { to: '/app/reports', label: 'Laporan', icon: BarChart3 },
  { to: '/app/settings', label: 'Pengaturan', icon: Settings },
];
const managementNav = [
  { to: '/app/themes', label: 'Galeri tema', icon: Palette },
  { to: '/app/team', label: 'Tim & petugas', icon: UsersRound },
  { to: '/app/settings', label: 'Pengaturan', icon: Settings },
];

export interface AppOutletContext { openGuestModal: () => void }

const titles: Record<string, { title: string; eyebrow: string }> = {
  '/app': { title: 'Dashboard', eyebrow: 'Ringkasan' },
  '/app/events': { title: 'Acara saya', eyebrow: 'Pengelolaan' },
  '/app/guests': { title: 'Buku tamu', eyebrow: 'Kehadiran' },
  '/app/reports': { title: 'Laporan & analitik', eyebrow: 'Wawasan' },
  '/app/team': { title: 'Tim & petugas', eyebrow: 'Akses acara' },
  '/app/themes': { title: 'Galeri Tema', eyebrow: 'Penerimaan tamu' },
  '/app/settings': { title: 'Pengaturan', eyebrow: 'Akun & acara' },
};

export function AppLayout() {
  const { user, events, selectedEvent, setSelectedEventId, guests, isDemo, isOnline, syncing, syncNow, refreshData, logout, notify, getEventPermissions, entitlement, ownedEventCount, eventLimit } = useApp();
  const [pullDistance, setPullDistance] = useState(0);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [unsyncedLogoutCount, setUnsyncedLogoutCount] = useState<number | null>(null);
  const pullBusyRef = useRef(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [eventMenu, setEventMenu] = useState(false);
  const [userMenu, setUserMenu] = useState(false);
  const [guestModal, setGuestModal] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const canManageGuests = getEventPermissions(selectedEvent?.id).manageGuests;
  const openGuestModal = useCallback(() => {
    if (!getEventPermissions().manageGuests) {
      notify('Akses hanya-baca', 'Peran Anda pada acara ini tidak mengizinkan pencatatan atau perubahan tamu.', 'error');
      return;
    }
    setGuestModal(true);
  }, [getEventPermissions, notify]);
  const page = titles[location.pathname] || { title: 'BukuTamu', eyebrow: 'Platform' };
  const pending = guests.filter((guest) => guest.syncStatus !== 'SYNCED').length;
  const isNativeAndroid = typeof document !== 'undefined'
    && document.documentElement.dataset.appPlatform === 'android';

  useEffect(() => {
    setSidebarOpen(false); setEventMenu(false); setUserMenu(false);
    const pageContent = document.querySelector<HTMLElement>('.page-content');
    if (pageContent) pageContent.scrollTop = 0;
  }, [location.pathname]);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        navigate('/app/guests?focus=search');
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [navigate]);

  // Android pull-to-refresh: drag down from the top of the page to reload local data and sync when online.
  useEffect(() => {
    if (!isNativeAndroid) return;
    const el = document.querySelector<HTMLElement>('.page-content');
    if (!el) return;
    const threshold = 64;
    let startY = 0;
    let tracking = false;
    let distance = 0;
    const onStart = (event: TouchEvent) => {
      tracking = el.scrollTop <= 0 && !pullBusyRef.current;
      startY = event.touches[0]?.clientY ?? 0;
    };
    const onMove = (event: TouchEvent) => {
      if (!tracking) return;
      const dy = (event.touches[0]?.clientY ?? 0) - startY;
      distance = dy > 0 ? Math.min(96, dy * 0.5) : 0;
      setPullDistance(distance);
    };
    const onEnd = async () => {
      if (!tracking) return;
      tracking = false;
      const ready = distance >= threshold;
      distance = 0;
      if (!ready) { setPullDistance(0); return; }
      pullBusyRef.current = true;
      setPullRefreshing(true);
      setPullDistance(threshold);
      try {
        await refreshData();
        if (!isDemo && navigator.onLine) await syncNow();
      } catch (error) {
        notify('Pembaruan belum selesai', error instanceof Error ? error.message : 'Coba lagi saat koneksi stabil.', 'error');
      } finally {
        pullBusyRef.current = false;
        setPullRefreshing(false);
        setPullDistance(0);
      }
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: true });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [isNativeAndroid, isDemo, refreshData, syncNow, notify]);

  const doLogout = async (options?: { discardUnsynced?: boolean }) => {
    try { await logout(options); setUnsyncedLogoutCount(null); navigate('/login'); }
    catch (error) {
      setUserMenu(false);
      const coded = error as Error & { code?: string; pending?: number };
      if (coded.code === 'PENDING_UNSYNCED') { setUnsyncedLogoutCount(coded.pending ?? 0); return; }
      notify('Logout ditunda', error instanceof Error ? error.message : 'Sinkronkan perubahan dahulu.', 'error');
    }
  };
  const retryLogoutAfterSync = async () => {
    await syncNow();
    await doLogout();
  };

  return <div className="app-shell">
    <Modal open={unsyncedLogoutCount !== null} onClose={() => setUnsyncedLogoutCount(null)} title="Ada perubahan belum terkirim" description={`${unsyncedLogoutCount ?? 0} perubahan belum sampai ke server.`} size="sm">
      <p className="modal-explanation">Jika keluar sekarang, perubahan ini dihapus dari perangkat dan tidak dapat dipulihkan dari akun ini. Kirim ulang dahulu, atau buat cadangan lewat Pengaturan &gt; Offline &amp; sinkronisasi.</p>
      <div className="modal__footer">
        <Button variant="ghost" onClick={() => setUnsyncedLogoutCount(null)}>Batal</Button>
        <Button variant="secondary" disabled={!isOnline} onClick={() => void retryLogoutAfterSync()}>Kirim ulang lalu keluar</Button>
        <Button variant="danger" onClick={() => void doLogout({ discardUnsynced: true })}>Keluar & hapus</Button>
      </div>
    </Modal>
    {sidebarOpen && <button className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} aria-label="Tutup navigasi" />}
    <aside className={`sidebar ${sidebarOpen ? 'sidebar--open' : ''}`}>
      <div className="sidebar__top"><Logo /><button className="sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Tutup menu"><X size={20} /></button></div>
      {isDemo && <div className="demo-label"><Sparkles size={13} />Mode coba</div>}
      <div className="event-switcher-wrap">
        <button className="event-switcher" onClick={() => setEventMenu((open) => !open)} aria-expanded={eventMenu}>
          <Avatar name={selectedEvent?.name || 'Acara'} src={selectedEvent?.photoUrl} square />
          <span><small>ACARA AKTIF</small><strong>{selectedEvent?.name || 'Pilih acara'}</strong></span><ChevronDown size={16} />
        </button>
        {eventMenu && <div className="event-switcher-menu"><div className="popover-label">PILIH ACARA</div>{events.map((event) => <button key={event.id} className={event.id === selectedEvent?.id ? 'selected' : ''} onClick={() => { setSelectedEventId(event.id); setEventMenu(false); }}><Avatar name={event.name} src={event.photoUrl} size="sm" square /><span><strong>{event.name}</strong><small>{event.status === 'active' ? 'Aktif' : 'Selesai'}</small></span>{event.id === selectedEvent?.id && <CheckCircle2 size={16} />}</button>)}<Link to="/app/events"><Plus size={15} />Kelola semua acara</Link></div>}
      </div>
      <nav className="sidebar__nav" aria-label="Navigasi utama">
        <span className="nav-label">MENU UTAMA</span>
        {mainNav.map(({ to, label, icon: Icon, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => isActive ? 'active' : ''}>{({ isActive }) => <><Icon size={20} weight={isActive ? 'fill' : 'regular'} /><span>{label}</span>{label === 'Buku tamu' && pending > 0 && <i className="nav-count">{pending}</i>}</>}</NavLink>)}
        <span className="nav-label nav-label--second">PENGELOLAAN</span>
        {managementNav.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} className={({ isActive }) => isActive ? 'active' : ''}><Icon size={19} /><span>{label}</span></NavLink>)}
      </nav>
      <div className="sidebar__bottom">
        <div className="plan-card"><div><span><Sparkles size={15} />Paket {entitlement.planName}</span><Badge tone={entitlement.source === 'server' ? 'green' : 'gold'}>{isDemo ? 'Coba' : entitlement.source === 'cache' ? 'Cache' : entitlement.status === 'trialing' ? 'Uji coba' : entitlement.status === 'active' ? 'Aktif' : entitlement.status}</Badge></div><p>{isDemo ? 'Data contoh; kuota tidak diterapkan.' : eventLimit === null ? `${ownedEventCount} acara; jumlah acara paket tidak dibatasi.` : `${ownedEventCount}/${eventLimit} acara · batas khusus akun.`}</p><Link to="/app/settings">Lihat informasi paket<ChevronRight size={14} /></Link></div>
        <div className="sidebar-user-wrap">
          <button className="sidebar-user" onClick={() => setUserMenu((open) => !open)}><Avatar name={user?.name || 'Pengguna'} /><span><strong>{user?.name}</strong><small>{user?.email}</small></span><ChevronDown size={15} /></button>
          {userMenu && <div className="user-menu"><div><strong>{user?.name}</strong><span>{isDemo ? 'Akun demonstrasi' : user?.email}</span></div><Link to="/app/settings"><Settings size={16} />Pengaturan akun</Link><button onClick={() => void doLogout()}><LogOut size={16} />Keluar</button></div>}
        </div>
      </div>
    </aside>
    <main className="main-shell">
      {!isOnline && <div className="offline-banner"><CloudOff size={16} /><span>Anda sedang offline. Perubahan disimpan di perangkat dan akan dikirim saat koneksi pulih.</span></div>}
      <header className={`topbar ${isNativeAndroid ? 'topbar--android' : 'topbar--web'}`}>
        <div className={`topbar__title ${isNativeAndroid ? 'topbar__title--android' : ''}`}>
          <button className="mobile-menu" onClick={() => setSidebarOpen(true)} aria-label="Buka menu"><Menu size={22} /></button>
          {isNativeAndroid && <Logo compact />}
          <div><span>{page.eyebrow}</span><h1>{page.title}</h1></div>
        </div>
        <div className="topbar__actions">
          <button className="global-search" onClick={() => navigate('/app/guests?focus=search')}><Search size={17} /><span>Cari tamu atau acara...</span><kbd><Command size={11} />K</kbd></button>
          <button className="sync-pill" onClick={() => void syncNow()} disabled={syncing} title={isDemo ? 'Perbarui penyimpanan lokal (mode pratinjau)' : 'Sinkronkan sekarang'}>
            {!isOnline ? <CloudOff size={15} /> : isDemo ? <CheckCircle2 size={15} /> : <Wifi size={15} />}<span>{syncing ? 'Memproses...' : pending ? `${pending} menunggu` : isDemo ? 'Tersimpan lokal' : 'Tersinkron'}</span><RefreshCw size={13} className={syncing ? 'spin' : ''} />
          </button>
          <button className="icon-button notification-button" aria-label="Lihat status antrean" onClick={() => notify('Status antrean', pending ? `${pending} catatan menunggu atau gagal disinkronkan. Buka Buku tamu untuk melihat statusnya.` : 'Tidak ada catatan yang menunggu sinkronisasi.', pending ? 'info' : 'success')}><Bell size={19} />{pending > 0 && <i />}</button>
          <Button className="topbar-add" icon={<Plus size={18} />} onClick={openGuestModal} disabled={!canManageGuests} title={!canManageGuests ? 'Peran Anda hanya dapat melihat data pada acara ini' : undefined}>Catat tamu</Button>
        </div>
      </header>
      {isNativeAndroid && (pullDistance > 0 || pullRefreshing) && <div className="pull-refresh" role="status" aria-live="polite" style={{ height: pullRefreshing ? 44 : pullDistance }}>
        <LoaderCircle className={pullRefreshing ? 'spin' : undefined} size={18} />
        <span>{pullRefreshing ? 'Memperbarui…' : pullDistance >= 64 ? 'Lepaskan untuk memperbarui' : 'Tarik untuk memperbarui'}</span>
      </div>}
      <div className="page-content"><Outlet context={{ openGuestModal } satisfies AppOutletContext} /></div>
    </main>
    <nav className="mobile-bottom-nav" aria-label="Navigasi seluler">{isNativeAndroid ? androidBottomNav.map(({ to, label, icon: Icon, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => isActive ? 'active' : ''}>{({ isActive }) => <><Icon size={21} weight={isActive ? 'fill' : 'regular'} /><span>{label}</span></>}</NavLink>) : <>{mainNav.map(({ to, label, icon: Icon, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => isActive ? 'active' : ''}>{({ isActive }) => <><Icon size={22} weight={isActive ? 'fill' : 'regular'} /><span>{label === 'Acara saya' ? 'Acara' : label === 'Buku tamu' ? 'Tamu' : label}</span></>}</NavLink>)}<button onClick={openGuestModal} className="mobile-add" aria-label="Catat tamu" disabled={!canManageGuests}><Plus size={22} weight="bold" /><span className="mobile-add__label">Catat</span></button></>}</nav>
    <GuestFormModal open={guestModal} onClose={() => setGuestModal(false)} />
    {selectedEvent && <Link className="floating-public-link" to={`/e/${selectedEvent.publicSlug}`} target="_blank" title="Buka halaman publik"><ExternalLink size={17} /></Link>}
  </div>;
}
