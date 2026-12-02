import { BookOpenCheck, ChevronLeft, ChevronRight, Download, Edit3, Filter, MoreHorizontal, Plus, Search, Smartphone, Trash2, UserCheck, Users, UsersRound, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import type { AppOutletContext } from '../components/AppLayout';
import { GuestFormModal } from '../components/EventModals';
import { Avatar, Badge, Button, EmptyState, Modal, SearchInput, Select } from '../components/UI';
import { useApp } from '../context/AppContext';
import { formatDateTime, formatTime } from '../lib/format';
import { downloadCsv } from '../lib/stats';
import type { GuestEntry } from '../types';

const PAGE_SIZE = 12;

export default function Guests() {
  const { events, guests, selectedEvent, setSelectedEventId, deleteGuest, isDemo, features, getEventPermissions, notify } = useApp();
  const { openGuestModal } = useOutletContext<AppOutletContext>();
  const [params, setParams] = useSearchParams();
  const searchRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState('all');
  const [period, setPeriod] = useState('all');
  const [page, setPage] = useState(1);
  const [editGuest, setEditGuest] = useState<GuestEntry | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GuestEntry | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const eventId = params.get('event') || selectedEvent?.id || 'all';

  useEffect(() => {
    if (params.get('focus') === 'search') {
      window.setTimeout(() => searchRef.current?.querySelector('input')?.focus(), 100);
      params.delete('focus'); setParams(params, { replace: true });
    }
  }, [params, setParams]);
  useEffect(() => setPage(1), [search, method, period, eventId]);

  const filtered = useMemo(() => guests.filter((guest) => {
    const haystack = `${guest.guestName} ${guest.origin} ${guest.visitPurpose || ''} ${guest.whatsapp || ''} ${guest.createdByName || ''}`.toLowerCase();
    const searchMatch = haystack.includes(search.trim().toLowerCase());
    const eventMatch = eventId === 'all' || guest.eventId === eventId;
    const methodMatch = method === 'all' || guest.inputMethod === method;
    const arrival = new Date(guest.arrivedAt);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const periodMatch = period === 'all' || (period === 'today' && arrival >= today) || (period === '7days' && arrival >= new Date(Date.now() - 7 * 86400000));
    return searchMatch && eventMatch && methodMatch && periodMatch;
  }), [guests, search, eventId, method, period]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const eventName = eventId === 'all' ? 'semua-acara' : events.find((event) => event.id === eventId)?.name || 'acara';
  const totalAttendees = filtered.reduce((sum, guest) => sum + guest.attendeeCount, 0);
  const exportEnabled = features.guest_export !== false;
  const exportableGuests = exportEnabled ? filtered.filter((guest) => getEventPermissions(guest.eventId).exportGuests) : [];
  const canManageSelectedGuests = getEventPermissions(selectedEvent?.id).manageGuests;
  const changeEvent = (value: string) => {
    if (value === 'all') { params.set('event', 'all'); setParams(params); }
    else { setSelectedEventId(value); params.delete('event'); setParams(params); }
  };
  const reset = () => { setSearch(''); setMethod('all'); setPeriod('all'); changeEvent('all'); };
  const renderGuestCard = (guest: GuestEntry) => {
    const event = events.find((item) => item.id === guest.eventId);
    const permissions = getEventPermissions(guest.eventId);
    const canExport = permissions.exportGuests && exportEnabled;
    const canAct = permissions.manageGuests || canExport;
    const isOpen = openRow === guest.id;
    return <article className="guest-card" key={guest.id}>
      <header className="guest-card__header">
        <Avatar name={guest.guestName} />
        <div className="guest-card__identity"><strong>{guest.guestName}</strong><span>{guest.origin || 'Asal tidak dicantumkan'}</span></div>
        {canAct && <button className="guest-card__more row-action" onClick={() => setOpenRow(isOpen ? null : guest.id)} aria-label={`Aksi untuk ${guest.guestName}`} aria-expanded={isOpen}><MoreHorizontal size={19} /></button>}
        {isOpen && <div className="row-menu guest-card__menu">
          {permissions.manageGuests && <button onClick={() => { setEditGuest(guest); setOpenRow(null); }}><Edit3 size={15} />Edit catatan</button>}
          {canExport && <button onClick={() => { downloadCsv([guest], eventName); setOpenRow(null); }}><Download size={15} />Ekspor baris</button>}
          {permissions.manageGuests && <button className="danger" onClick={() => { setDeleteTarget(guest); setOpenRow(null); }}><Trash2 size={15} />Hapus catatan</button>}
        </div>}
      </header>
      <div className="guest-card__event"><span>ACARA</span><strong>{event?.name || 'Acara tidak tersedia'}</strong></div>
      <div className="guest-card__details">
        <div><span>KEDATANGAN</span><strong>{formatDateTime(guest.arrivedAt).split(' · ')[0]}</strong><small>{formatTime(guest.arrivedAt)} WIB</small></div>
        <div><span>ROMBONGAN</span><strong>{guest.attendeeCount} orang</strong><small>{guest.inputMethod === 'staff' ? 'Dicatat petugas' : 'Input mandiri'}</small></div>
      </div>
      <footer className="guest-card__footer">
        <Badge tone={guest.inputMethod === 'staff' ? 'blue' : 'green'}>{guest.inputMethod === 'staff' ? <UserCheck size={12} /> : <Smartphone size={12} />}{guest.inputMethod === 'staff' ? 'Petugas' : 'Mandiri'}</Badge>
        <Badge tone={guest.syncStatus === 'SYNCED' ? 'green' : guest.syncStatus === 'FAILED' ? 'red' : 'gold'} dot>{isDemo ? 'Lokal' : guest.syncStatus === 'SYNCED' ? 'Terkirim' : guest.syncStatus === 'FAILED' ? 'Gagal' : 'Menunggu'}</Badge>
      </footer>
    </article>;
  };

  return <div className="guests-page">
    <section className="page-heading"><div><h2>Buku tamu</h2><p>Telusuri dan kelola seluruh catatan kehadiran yang berhak Anda akses.</p></div><div className="button-row"><Button variant="secondary" icon={<Download size={17} />} onClick={() => downloadCsv(exportableGuests, eventName)} disabled={!exportableGuests.length} title={!exportableGuests.length ? 'Tidak ada catatan dengan izin ekspor' : undefined}>Ekspor CSV</Button><Button icon={<Plus size={18} />} onClick={openGuestModal} disabled={!canManageSelectedGuests}>Catat tamu</Button></div></section>
    <section className="guest-summary-strip"><div><BookOpenCheck size={18} /><span><strong>{filtered.length}</strong> entri ditemukan</span></div><i /><div><UsersRound size={18} /><span><strong>{totalAttendees}</strong> total orang hadir</span></div><i /><div><UserCheck size={18} /><span><strong>{filtered.filter((guest) => guest.inputMethod === 'staff').length}</strong> input petugas</span></div><i /><div><Smartphone size={18} /><span><strong>{filtered.filter((guest) => guest.inputMethod === 'self').length}</strong> input mandiri</span></div></section>
    <section className="panel guest-book-panel">
      <div className={`guest-filters ${mobileFiltersOpen ? 'guest-filters--expanded' : ''}`}><div ref={searchRef} className="guest-search"><SearchInput value={search} onChange={setSearch} placeholder="Cari nama, keluarga, WhatsApp, atau petugas..." />{search && <button onClick={() => setSearch('')} aria-label="Hapus pencarian"><X size={15} /></button>}</div><Select value={eventId} onChange={(event) => changeEvent(event.target.value)} aria-label="Filter acara"><option value="all">Semua acara</option>{events.map((event) => <option value={event.id} key={event.id}>{event.name}</option>)}</Select><Select value={method} onChange={(event) => setMethod(event.target.value)} aria-label="Filter metode input"><option value="all">Semua metode</option><option value="staff">Input petugas</option><option value="self">Input mandiri</option></Select><Select className="guest-period-select" id="guest-period" value={period} onChange={(event) => setPeriod(event.target.value)} aria-label="Filter periode"><option value="all">Semua waktu</option><option value="today">Hari ini</option><option value="7days">7 hari terakhir</option></Select><button className="filter-icon-button" onClick={() => setMobileFiltersOpen((open) => !open)} aria-label={mobileFiltersOpen ? 'Sembunyikan filter periode' : 'Tampilkan filter periode'} aria-expanded={mobileFiltersOpen} aria-controls="guest-period" title="Tampilkan filter periode"><Filter size={17} /></button></div>
      {(search || method !== 'all' || period !== 'all' || eventId === 'all') && <div className="active-filters"><span>Filter aktif:</span>{eventId === 'all' && <Badge>Semua acara</Badge>}{method !== 'all' && <Badge>{method === 'staff' ? 'Petugas' : 'Mandiri'}</Badge>}{period !== 'all' && <Badge>{period === 'today' ? 'Hari ini' : '7 hari'}</Badge>}<button onClick={reset}>Atur ulang</button></div>}
      {visible.length ? <><div className="table-wrap guests-table-wrap"><table className="data-table guests-table"><thead><tr><th>TAMU / ROMBONGAN</th><th>ACARA</th><th>WAKTU KEDATANGAN</th><th>METODE INPUT</th><th>JUMLAH</th><th>STATUS</th><th><span className="sr-only">Aksi</span></th></tr></thead><tbody>{visible.map((guest) => {
        const event = events.find((item) => item.id === guest.eventId);
        const permissions = getEventPermissions(guest.eventId);
        return <tr key={guest.id}><td><div className="guest-cell"><Avatar name={guest.guestName} /><div><strong>{guest.guestName}</strong><small>{guest.origin || 'Asal tidak dicantumkan'}</small></div></div></td><td><span className="table-event-name">{event?.name || 'Acara tidak tersedia'}</span></td><td><div className="time-cell"><strong>{formatDateTime(guest.arrivedAt).split(' · ')[0]}</strong><small>{formatTime(guest.arrivedAt)} WIB</small></div></td><td><Badge tone={guest.inputMethod === 'staff' ? 'blue' : 'green'}>{guest.inputMethod === 'staff' ? <UserCheck size={12} /> : <Smartphone size={12} />}{guest.inputMethod === 'staff' ? 'Petugas' : 'Mandiri'}</Badge><small className="input-by">{guest.createdByName}</small></td><td><span className="attendee-count"><Users size={14} />{guest.attendeeCount}</span></td><td><Badge tone={guest.syncStatus === 'SYNCED' ? 'green' : guest.syncStatus === 'FAILED' ? 'red' : 'gold'} dot>{isDemo ? 'Lokal' : guest.syncStatus === 'SYNCED' ? 'Terkirim' : guest.syncStatus === 'FAILED' ? 'Gagal' : 'Menunggu'}</Badge></td><td className="row-menu-cell">{(permissions.manageGuests || (permissions.exportGuests && exportEnabled)) && <><button className="row-action" onClick={() => setOpenRow(openRow === guest.id ? null : guest.id)} aria-label={`Aksi untuk ${guest.guestName}`}><MoreHorizontal size={18} /></button>{openRow === guest.id && <div className="row-menu">{permissions.manageGuests && <button onClick={() => { setEditGuest(guest); setOpenRow(null); }}><Edit3 size={15} />Edit catatan</button>}{permissions.exportGuests && exportEnabled && <button onClick={() => { downloadCsv([guest], eventName); setOpenRow(null); }}><Download size={15} />Ekspor baris</button>}{permissions.manageGuests && <button className="danger" onClick={() => { setDeleteTarget(guest); setOpenRow(null); }}><Trash2 size={15} />Hapus catatan</button>}</div>}</>}</td></tr>;
      })}</tbody></table></div><div className="guest-card-list">{visible.map(renderGuestCard)}</div><footer className="table-pagination"><span>Menampilkan <strong>{(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filtered.length)}</strong> dari <strong>{filtered.length}</strong> entri</span><div><button disabled={page === 1} onClick={() => setPage((value) => value - 1)} aria-label="Halaman sebelumnya"><ChevronLeft size={17} /></button>{Array.from({ length: Math.min(pageCount, 5) }, (_, index) => index + 1).map((number) => <button key={number} className={page === number ? 'active' : ''} onClick={() => setPage(number)}>{number}</button>)}{pageCount > 5 && <span>…</span>}<button disabled={page === pageCount} onClick={() => setPage((value) => value + 1)} aria-label="Halaman berikutnya"><ChevronRight size={17} /></button></div></footer></> : <EmptyState icon={<Search size={27} />} title="Tidak ada catatan yang cocok" description="Ubah kata kunci atau filter untuk menemukan catatan tamu." action={<Button variant="secondary" onClick={reset}>Atur ulang filter</Button>} />}
    </section>
    <div className="privacy-footnote"><BookOpenCheck size={14} />Ekspor hanya memuat catatan yang sedang ditampilkan dan berhak Anda akses.</div>
    <GuestFormModal open={Boolean(editGuest)} onClose={() => setEditGuest(null)} entry={editGuest} />
    <Modal open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Hapus catatan tamu?" description="Tindakan ini tidak dapat dibatalkan." size="sm">{deleteTarget && <div><div className="delete-confirm-person"><Avatar name={deleteTarget.guestName} /><div><strong>{deleteTarget.guestName}</strong><span>{deleteTarget.attendeeCount} orang · {formatDateTime(deleteTarget.arrivedAt)}</span></div></div><p className="modal-explanation">Catatan kehadiran akan dihapus dari rekap. Pada mode online, penghapusan divalidasi kembali oleh hak akses server.</p><div className="modal__footer"><Button variant="ghost" onClick={() => setDeleteTarget(null)}>Batal</Button><Button variant="danger" icon={<Trash2 size={16} />} onClick={async () => { try { await deleteGuest(deleteTarget.id); setDeleteTarget(null); } catch (error) { notify('Catatan belum dihapus', error instanceof Error ? error.message : 'Coba kembali.', 'error'); } }}>Hapus catatan</Button></div></div>}</Modal>
  </div>;
}
