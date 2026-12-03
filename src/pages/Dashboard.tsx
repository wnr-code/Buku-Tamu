import { ArrowRight, BookOpenCheck, CalendarDays, CheckCircle2, Clock3, Crown, ExternalLink, Eye, Link2, MapPin, MessageSquareText, MoreHorizontal, Palette, Plus, QrCode, Smartphone, TrendingUp, UserCheck, Users, UsersRound } from '../icons';
import { useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Link, useOutletContext } from 'react-router-dom';
import type { AppOutletContext } from '../components/AppLayout';
import { EventStatusBadge, QrModal } from '../components/EventModals';
import { Avatar, Badge, Button, EmptyState, Modal, Select } from '../components/UI';
import { useApp } from '../context/AppContext';
import { formatDate, formatDateTime, formatNumber, formatTime, greeting, relativeTime } from '../lib/format';
import { calculateEventStats, calculateHourlyStats } from '../lib/stats';
import type { GuestEntry } from '../types';

export default function Dashboard() {
  const { user, selectedEvent, guests, staff, isDemo, entitlement, notify } = useApp();
  const { openGuestModal } = useOutletContext<AppOutletContext>();
  const [qrOpen, setQrOpen] = useState(false);
  const [chartMetric, setChartMetric] = useState<'entries' | 'attendees'>('attendees');
  const [selectedGuest, setSelectedGuest] = useState<GuestEntry | null>(null);
  const isNativeAndroid = typeof document !== 'undefined'
    && document.documentElement.dataset.appPlatform === 'android';
  const chartAccent = isNativeAndroid ? '#08a9bd' : '#3b866b';
  const chartStroke = isNativeAndroid ? '#087b9e' : '#2c7358';
  const eventGuests = useMemo(() => guests.filter((guest) => guest.eventId === selectedEvent?.id), [guests, selectedEvent?.id]);
  const stats = useMemo(() => calculateEventStats(eventGuests), [eventGuests]);
  const hourly = useMemo(() => calculateHourlyStats(eventGuests), [eventGuests]);
  const eventStaff = staff.filter((member) => member.eventId === selectedEvent?.id && member.status !== 'revoked');
  const peak = hourly.reduce((best, item) => item.attendees > best.attendees ? item : best, hourly[0]);
  const guestQuotaValue = entitlement.guestQuotaUnlimited
    ? `${formatNumber(entitlement.guestUsage)} tamu digunakan`
    : `${formatNumber(entitlement.guestUsage)} / ${formatNumber(entitlement.guestLimit ?? 50)} tamu`;
  const guestQuotaCaption = isDemo
    ? 'Pratinjau demo · kuota production tidak diterapkan'
    : entitlement.source === 'server'
      ? 'Kuota akun diverifikasi server'
      : entitlement.source === 'cache'
        ? 'Kuota akun dari cache perangkat'
        : 'Status kuota belum diverifikasi';

  if (!selectedEvent) return <EmptyState icon={<CalendarDays size={28} />} title="Belum ada acara" description="Buat acara pertama Anda untuk mulai mencatat kehadiran tamu." action={<Link to="/app/events" className="button button--primary button--md">Buat acara</Link>} />;

  const cards = [
    { label: 'Total entri tamu', value: stats.entryCount, icon: BookOpenCheck, color: 'green', note: 'Catatan masuk pada acara ini' },
    { label: 'Total orang hadir', value: stats.attendeeCount, icon: UsersRound, color: 'gold', note: `Rata-rata ${(stats.attendeeCount / Math.max(stats.entryCount, 1)).toFixed(1)} orang / entri` },
    { label: 'Input petugas', value: stats.staffCount, icon: UserCheck, color: 'blue', note: `${Math.round(stats.staffCount / Math.max(stats.entryCount, 1) * 100)}% dari total entri` },
    { label: 'Input mandiri', value: stats.selfCount, icon: Smartphone, color: 'purple', note: `${Math.round(stats.selfCount / Math.max(stats.entryCount, 1) * 100)}% dari total entri` },
  ];

  return <div className="dashboard-page">
    <section className="welcome-row">
      <div><p className="welcome-kicker">{greeting()}, {user?.name.split(' ')[0]} <span>👋</span></p><h2>Setiap sambutan, tercatat dengan baik.</h2><p>Berikut ringkasan kehadiran untuk <strong>{selectedEvent.name}</strong>.</p></div>
      <div className="welcome-actions">{isNativeAndroid ? <Button icon={<Plus size={18} />} onClick={openGuestModal}>Catat tamu</Button> : <Link to={`/e/${selectedEvent.publicSlug}`} target="_blank" className="button button--secondary button--md"><ExternalLink size={17} />Halaman tamu</Link>}<Button icon={<QrCode size={17} />} variant={isNativeAndroid ? 'secondary' : 'soft'} onClick={() => setQrOpen(true)}>Bagikan QR</Button></div>
    </section>
    {isDemo && <div className="preview-notice"><Eye size={16} /><span><strong>Pratinjau dengan data contoh.</strong> Perubahan disimpan di browser ini dan tidak dikirim ke Supabase.</span><Link to="/app/settings">Lihat status integrasi<ArrowRight size={14} /></Link></div>}
    {isNativeAndroid && <nav className="dashboard-shortcuts" aria-label="Akses cepat">
      <Link to="/app/events" className="dashboard-shortcut dashboard-shortcut--blue"><span><CalendarDays size={20} /></span><strong>Acara</strong><small>Jadwal & lokasi</small></Link>
      <Link to="/app/themes" className="dashboard-shortcut dashboard-shortcut--teal"><span><Palette size={20} /></span><strong>Galeri tema</strong><small>Pratinjau desain</small></Link>
      <Link to="/app/settings?section=plan" className="dashboard-shortcut dashboard-shortcut--gold"><span><Crown size={20} /></span><strong>Paket</strong><small>Kuota & produk</small></Link>
      <Link to="/app/reports" className="dashboard-shortcut dashboard-shortcut--purple"><span><TrendingUp size={20} /></span><strong>Laporan</strong><small>Ringkasan tamu</small></Link>
    </nav>}
    <section className="stats-grid" aria-label="Statistik kehadiran">
      {cards.map(({ label, value, icon: Icon, color, note }) => <article className="stat-card" key={label}><div className="stat-card__top"><span className={`stat-icon stat-icon--${color}`}><Icon size={21} /></span><span className="stat-card__label">{label}</span><button aria-label={`Informasi ${label}`} onClick={() => notify(label, note, 'info')}><MoreHorizontal size={18} /></button></div><div className="stat-card__value">{formatNumber(value)}<span>{label === 'Total orang hadir' ? 'orang' : 'entri'}</span></div><p><TrendingUp size={13} />{note}</p></article>)}
    </section>
    {isNativeAndroid && user?.role === 'owner' && <section className="dashboard-quota" aria-label="Paket dan kuota tamu">
      <div className="dashboard-quota__plan"><span><Crown size={18} /></span><div><small>PAKET AKTIF</small><strong>{entitlement.planName}</strong></div></div>
      <div className="dashboard-quota__usage"><strong>{guestQuotaValue}</strong><small>{guestQuotaCaption}</small></div>
      <Link to="/app/settings?section=plan" aria-label="Lihat paket dan kuota"><ArrowRight size={18} /></Link>
    </section>}
    <section className="dashboard-main-grid">
      <article className="panel attendance-chart-panel">
        <header className="panel__header"><div><h3>Grafik kedatangan tamu</h3><p>Distribusi berdasarkan waktu pencatatan</p></div><Select value={chartMetric} onChange={(event) => setChartMetric(event.target.value as 'entries' | 'attendees')} aria-label="Metrik grafik"><option value="attendees">Orang hadir</option><option value="entries">Entri tamu</option></Select></header>
        <div className="chart-summary"><div><strong>{formatNumber(chartMetric === 'attendees' ? stats.attendeeCount : stats.entryCount)}</strong><span>{chartMetric === 'attendees' ? 'orang hadir' : 'total entri'}</span></div><Badge tone="green"><Clock3 size={12} />Puncak {peak?.hour || '—'}</Badge></div>
        <div className="attendance-chart" role="img" aria-label="Grafik kedatangan tamu per jam">
          <ResponsiveContainer width="100%" height="100%"><AreaChart data={hourly} margin={{ top: 12, right: 8, left: -20, bottom: 0 }}>
            <defs><linearGradient id="attendanceFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={chartAccent} stopOpacity={0.3} /><stop offset="100%" stopColor={chartAccent} stopOpacity={0.015} /></linearGradient></defs>
            <CartesianGrid vertical={false} stroke="#e9ede8" strokeDasharray="4 4" />
            <XAxis dataKey="hour" axisLine={false} tickLine={false} tick={{ fill: '#8a948f', fontSize: 11 }} interval={1} dy={8} />
            <YAxis axisLine={false} tickLine={false} tick={{ fill: '#8a948f', fontSize: 11 }} allowDecimals={false} />
            <Tooltip cursor={{ stroke: isNativeAndroid ? '#b6dce8' : '#c8d8ce', strokeDasharray: '4 4' }} contentStyle={{ borderRadius: 12, border: `1px solid ${isNativeAndroid ? '#d9eaf2' : '#e3e9e4'}`, boxShadow: '0 8px 30px rgba(20,60,45,.12)', fontSize: 12 }} formatter={(value) => [Number(value), chartMetric === 'attendees' ? 'Orang hadir' : 'Entri tamu']} labelStyle={{ fontWeight: 700, color: isNativeAndroid ? '#0b316f' : '#173f35', marginBottom: 4 }} />
            <Area type="monotone" dataKey={chartMetric} stroke={chartStroke} strokeWidth={2.5} fill="url(#attendanceFill)" activeDot={{ r: 5, strokeWidth: 3, stroke: '#fff', fill: chartStroke }} dot={{ r: 2.5, fill: chartStroke, strokeWidth: 0 }} animationDuration={600} />
          </AreaChart></ResponsiveContainer>
        </div>
        <footer className="chart-footer"><span><i className="legend-dot" />{chartMetric === 'attendees' ? 'Jumlah orang hadir' : 'Jumlah entri tamu'}</span><span>Data diperbarui dari catatan terbaru</span></footer>
      </article>
      <article className="panel active-event-card">
        <div className="active-event-card__photo">{selectedEvent.photoUrl ? <img src={selectedEvent.photoUrl} alt={`Foto ${selectedEvent.name}`} /> : <div className="event-photo-placeholder"><CalendarDays size={34} /><span>{selectedEvent.type}</span></div>}<div className="photo-shade" /><div className="active-event-card__photo-top"><EventStatusBadge event={selectedEvent} /><button onClick={() => setQrOpen(true)} aria-label="Tampilkan QR acara"><QrCode size={18} /></button></div><div className="active-event-card__photo-title"><span>{selectedEvent.type}</span><h3>{selectedEvent.name}</h3></div></div>
        <div className="active-event-card__body"><div className="event-meta"><span><CalendarDays size={16} />{formatDate(selectedEvent.startsAt, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span><span><Clock3 size={16} />{formatTime(selectedEvent.startsAt)} WIB{selectedEvent.endsAt ? ` – ${formatTime(selectedEvent.endsAt)} WIB` : ''}</span><span><MapPin size={16} />{selectedEvent.location}</span></div><div className="event-public-status"><span className={selectedEvent.selfServiceEnabled ? 'status-dot' : 'status-dot status-dot--off'} /><div><strong>Form tamu {selectedEvent.selfServiceEnabled ? 'aktif' : 'nonaktif'}</strong><small>{selectedEvent.selfServiceEnabled ? 'Dapat diisi melalui link atau QR' : 'Hanya menerima input petugas'}</small></div><Link to={`/e/${selectedEvent.publicSlug}`} target="_blank" aria-label={`Buka form tamu ${selectedEvent.name} di tab baru`}><ExternalLink size={16} aria-hidden="true" /></Link></div><div className="event-card-actions"><Button variant="secondary" size="sm" icon={<Link2 size={15} />} onClick={() => setQrOpen(true)}>Bagikan tautan</Button><Link to="/app/team" className="event-staff-link"><span className="avatar-stack">{eventStaff.slice(0, 3).map((member) => <Avatar key={member.id} name={member.name} size="sm" />)}</span><span>{eventStaff.length} petugas</span><ChevronRightIcon /></Link></div></div>
      </article>
    </section>
    <section className="panel recent-guests-panel">
      <header className="panel__header"><div><h3>Kedatangan terbaru</h3><p>Pembaruan terakhir dari petugas dan input mandiri</p></div><Link to="/app/guests" className="text-link">Lihat semua tamu<ArrowRight size={15} /></Link></header>
      {eventGuests.length ? <div className="table-wrap"><table className="data-table recent-table"><thead><tr><th>NAMA TAMU / ROMBONGAN</th><th>ASAL / KELUARGA</th><th>WAKTU</th><th>METODE</th><th>JUMLAH</th><th><span className="sr-only">Aksi</span></th></tr></thead><tbody>{eventGuests.slice(0, 6).map((guest) => <tr key={guest.id} onClick={() => setSelectedGuest(guest)}><td><div className="guest-cell"><Avatar name={guest.guestName} /><div><strong>{guest.guestName}</strong><small>#{guest.id.replace('demo-guest-', 'BT-').toUpperCase()}</small></div></div></td><td><span className="muted-cell">{guest.origin || '—'}</span></td><td><div className="time-cell"><strong>{formatTime(guest.arrivedAt)}</strong><small>{relativeTime(guest.arrivedAt)}</small></div></td><td><Badge tone={guest.inputMethod === 'staff' ? 'blue' : 'green'}>{guest.inputMethod === 'staff' ? <UserCheck size={12} /> : <Smartphone size={12} />}{guest.inputMethod === 'staff' ? 'Petugas' : 'Mandiri'}</Badge></td><td><span className="attendee-count"><Users size={14} />{guest.attendeeCount} orang</span></td><td><button className="row-action" onClick={(event) => { event.stopPropagation(); setSelectedGuest(guest); }} aria-label={`Detail ${guest.guestName}`}><MoreHorizontal size={18} /></button></td></tr>)}</tbody></table></div> : <EmptyState icon={<UsersRound size={26} />} title="Belum ada tamu tercatat" description="Catat tamu pertama atau bagikan QR untuk input mandiri." action={<Button size="sm" onClick={openGuestModal}>Catat tamu</Button>} />}
    </section>
    <div className="dashboard-footnote"><CheckCircle2 size={14} /><span>{isDemo ? 'Data contoh tersimpan persisten di browser ini.' : 'Data kehadiran dilindungi oleh kebijakan akses Supabase.'}</span><span>·</span><span>{eventGuests.length} entri dimuat</span></div>
    <QrModal event={selectedEvent} open={qrOpen} onClose={() => setQrOpen(false)} />
    <Modal open={Boolean(selectedGuest)} onClose={() => setSelectedGuest(null)} title="Detail kehadiran" description={selectedGuest ? formatDateTime(selectedGuest.arrivedAt) : ''} size="sm">{selectedGuest && <div className="guest-detail"><div className="guest-detail__person"><Avatar name={selectedGuest.guestName} size="lg" /><div><h3>{selectedGuest.guestName}</h3><p>{selectedGuest.origin || 'Asal tidak dicantumkan'}</p></div></div><dl><div><dt>Tujuan kunjungan</dt><dd>{selectedGuest.visitPurpose || 'Tidak dicantumkan'}</dd></div><div><dt>Jumlah hadir</dt><dd>{selectedGuest.attendeeCount} orang</dd></div><div><dt>Metode input</dt><dd>{selectedGuest.inputMethod === 'staff' ? `Petugas · ${selectedGuest.createdByName}` : 'Mandiri oleh tamu'}</dd></div><div><dt>WhatsApp</dt><dd>{selectedGuest.whatsapp || '—'}</dd></div><div><dt>ID transaksi</dt><dd className="mono">{selectedGuest.id}</dd></div></dl>{selectedGuest.wishes && <blockquote><MessageSquareText size={18} /><p>“{selectedGuest.wishes}”</p></blockquote>}{selectedGuest.staffNotes && <div className="staff-note"><strong>Catatan petugas</strong><p>{selectedGuest.staffNotes}</p></div>}<Button variant="secondary" onClick={() => setSelectedGuest(null)}>Tutup</Button></div>}</Modal>
  </div>;
}

function ChevronRightIcon() { return <ArrowRight size={14} />; }
