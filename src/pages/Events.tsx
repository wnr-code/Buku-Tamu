import { ArrowRight, CalendarDays, CheckCircle2, Clock3, CloudSun, ExternalLink, Filter, Heart, MapPin, MoonStars, MoreHorizontal, Plus, QrCode, Search, Sparkles, UsersRound } from '../icons';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CreateEventModal, EventStatusBadge, QrModal } from '../components/EventModals';
import { LegacyEventLimitWarning } from '../components/LegacyEventLimitWarning';
import { Button, EmptyState, SearchInput, Select } from '../components/UI';
import { useApp } from '../context/AppContext';
import { formatDate, formatTime } from '../lib/format';
import { calculateEventStats } from '../lib/stats';
import type { EventItem } from '../types';

export default function Events() {
  const { events, guests, setSelectedEventId, selectedEvent, canCreateEvent, eventCreationBlockedReason, ownedEventCount, eventLimit, entitlement, isDemo } = useApp();
  const [createOpen, setCreateOpen] = useState(false);
  const [qrEvent, setQrEvent] = useState<EventItem | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const navigate = useNavigate();
  const filtered = useMemo(() => events.filter((event) => {
    const matchesSearch = `${event.name} ${event.organizer} ${event.location}`.toLowerCase().includes(search.toLowerCase());
    return matchesSearch && (status === 'all' || event.status === status);
  }), [events, search, status]);
  const manage = (event: EventItem) => { setSelectedEventId(event.id); navigate('/app'); };

  return <div className="events-page">
    <section className="page-heading"><div><h2>Semua buku tamu Anda</h2><p>Kelola acara, layanan instansi, petugas, dan halaman publik sesuai hak akses.</p></div><div className="event-create-control"><Button icon={<Plus size={18} />} onClick={() => setCreateOpen(true)} disabled={!canCreateEvent} title={eventCreationBlockedReason || undefined}>Buat buku tamu</Button>{eventLimit !== null && <small className={!canCreateEvent ? 'quota-warning' : ''}>{ownedEventCount}/{eventLimit} acara · batas khusus akun</small>}{!canCreateEvent && eventCreationBlockedReason && <p className="form-error" role="status">{eventCreationBlockedReason}</p>}</div></section>
    {!isDemo && entitlement.source === 'server' && entitlement.legacyPackageEventLimit !== null && <LegacyEventLimitWarning limit={entitlement.legacyPackageEventLimit} />}
    <section className="compact-stats"><div><span className="stat-icon stat-icon--green"><CalendarDays size={20} /></span><p>Total acara<strong>{events.length}</strong></p></div><div><span className="stat-icon stat-icon--gold"><CheckCircle2 size={20} /></span><p>Acara aktif<strong>{events.filter((event) => event.status === 'active').length}</strong></p></div><div><span className="stat-icon stat-icon--blue"><UsersRound size={20} /></span><p>Seluruh entri tamu<strong>{guests.length}</strong></p></div></section>
    <div className="toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Cari nama atau lokasi acara..." /><div className="toolbar__filters"><Filter size={16} /><Select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter status acara"><option value="all">Semua status</option><option value="active">Aktif</option><option value="completed">Selesai</option><option value="archived">Diarsipkan</option><option value="disabled">Dinonaktifkan</option></Select></div></div>
    {filtered.length ? <div className="event-grid">{filtered.map((event) => {
      const stats = calculateEventStats(guests.filter((guest) => guest.eventId === event.id));
      return <article className={`event-card ${selectedEvent?.id === event.id ? 'event-card--selected' : ''}`} key={event.id}>
        <div className="event-card__visual">{event.photoUrl ? <img src={event.photoUrl} alt="" /> : <div className={`event-placeholder event-placeholder--${event.type.toLowerCase().replace(' ', '-')}`}>{event.type === 'Aqiqah' ? <CloudSun size={36} weight="duotone" /> : event.type === 'Pengajian' ? <MoonStars size={36} weight="duotone" /> : event.type === 'Pernikahan' ? <Heart size={34} weight="duotone" /> : <Sparkles size={34} weight="duotone" />}<strong>{event.type}</strong></div>}<div className="event-card__visual-top"><EventStatusBadge event={event} /><button aria-label={`Kelola ${event.name}`} onClick={() => manage(event)}><MoreHorizontal size={19} /></button></div>{selectedEvent?.id === event.id && <span className="selected-ribbon"><CheckCircle2 size={13} />Sedang dibuka</span>}</div>
        <div className="event-card__body"><span className="event-type">{event.type}</span><h3>{event.name}</h3><p className="event-organizer">{event.organizer}</p><div className="event-card__meta"><span><CalendarDays size={15} />{formatDate(event.startsAt, { day: 'numeric', month: 'short', year: 'numeric' })}</span><span><Clock3 size={15} />{formatTime(event.startsAt)} WIB</span><span><MapPin size={15} />{event.location || 'Lokasi belum diisi'}</span></div><div className="event-card__numbers"><div><strong>{stats.entryCount}</strong><span>Entri tamu</span></div><i /><div><strong>{stats.attendeeCount}</strong><span>Orang hadir</span></div><i /><div><strong>{stats.selfCount}</strong><span>Input mandiri</span></div></div></div>
        <footer className="event-card__footer"><div><button className="button button--ghost button--sm" onClick={() => setQrEvent(event)}><QrCode size={16} />QR & tautan</button><a href={`/e/${event.publicSlug}`} target="_blank" rel="noreferrer" className="icon-button" aria-label="Buka halaman publik"><ExternalLink size={16} /></a></div><Button size="sm" variant={selectedEvent?.id === event.id ? 'secondary' : 'soft'} onClick={() => manage(event)}>Kelola acara<ArrowRight size={15} /></Button></footer>
      </article>;
    })}<button className="new-event-card" onClick={() => setCreateOpen(true)} disabled={!canCreateEvent} title={eventCreationBlockedReason || undefined}><span><Plus size={25} /></span><strong>{canCreateEvent ? 'Buat buku tamu baru' : 'Batas acara tercapai'}</strong><p>{eventCreationBlockedReason || <>Acara, kantor desa, sekolah,<br />pesantren, perusahaan, dan hotel</>}</p></button></div> : <EmptyState icon={<Search size={27} />} title="Acara tidak ditemukan" description="Coba kata kunci atau filter status yang berbeda." action={<Button variant="secondary" onClick={() => { setSearch(''); setStatus('all'); }}>Atur ulang filter</Button>} />}
    <CreateEventModal open={createOpen} onClose={() => setCreateOpen(false)} /><QrModal event={qrEvent} open={Boolean(qrEvent)} onClose={() => setQrEvent(null)} />
  </div>;
}
