import { ArrowDownToLine, BarChart3, BookOpenCheck, CalendarDays, Clock3, Download, FileText, PieChart, Printer, Smartphone, TrendingUp, UserCheck, UsersRound } from '../icons';
import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Avatar, Button, EmptyState, Select } from '../components/UI';
import { useApp } from '../context/AppContext';
import { formatNumber, formatTime } from '../lib/format';
import { calculateEventStats, calculateHourlyStats, downloadCsv } from '../lib/stats';

const webChartColors = ['#286b52', '#5d927b', '#8eb39e', '#c0cdbf', '#d9b873', '#ae8b50'];
const androidChartColors = ['#286fa8', '#3d8eb4', '#5da9b7', '#91c6c6', '#d7ac52', '#b98b36'];

export default function Reports() {
  const { events, guests, selectedEvent, setSelectedEventId, features, getEventPermissions } = useApp();
  const isNativeAndroid = typeof document !== 'undefined'
    && document.documentElement.dataset.appPlatform === 'android';
  const chartColors = isNativeAndroid ? androidChartColors : webChartColors;
  const chartPrimary = isNativeAndroid ? '#087d86' : '#377a5f';
  const chartSecondary = isNativeAndroid ? '#d5a13a' : '#d7b56d';
  const chartGrid = isNativeAndroid ? '#e0e9f2' : '#e9ede8';
  const [eventId, setEventId] = useState(selectedEvent?.id || 'all');
  const filtered = useMemo(() => guests.filter((guest) => eventId === 'all' || guest.eventId === eventId), [guests, eventId]);
  const stats = useMemo(() => calculateEventStats(filtered), [filtered]);
  const hourly = useMemo(() => calculateHourlyStats(filtered), [filtered]);
  const event = events.find((item) => item.id === eventId);
  const canExportReport = features.guest_export !== false && filtered.length > 0 && filtered.every((guest) => getEventPermissions(guest.eventId).exportGuests);
  const exportReport = () => { if (canExportReport) downloadCsv(filtered, event?.name || 'semua-acara'); };
  const peak = hourly.reduce((best, item) => item.attendees > best.attendees ? item : best, hourly[0]);
  const originData = useMemo(() => {
    const groups = new Map<string, { name: string; entries: number; attendees: number }>();
    filtered.forEach((guest) => {
      const name = guest.origin || 'Tidak dicantumkan';
      const group = groups.get(name) || { name, entries: 0, attendees: 0 };
      group.entries += 1; group.attendees += guest.attendeeCount; groups.set(name, group);
    });
    return [...groups.values()].sort((a, b) => b.attendees - a.attendees).slice(0, 6);
  }, [filtered]);
  const staffData = useMemo(() => {
    const groups = new Map<string, { name: string; entries: number; attendees: number }>();
    filtered.filter((guest) => guest.inputMethod === 'staff').forEach((guest) => {
      const name = guest.createdByName || 'Petugas';
      const group = groups.get(name) || { name, entries: 0, attendees: 0 };
      group.entries += 1; group.attendees += guest.attendeeCount; groups.set(name, group);
    });
    return [...groups.values()].sort((a, b) => b.entries - a.entries);
  }, [filtered]);

  return <div className="reports-page">
    <section className="page-heading"><div><h2>Laporan & analitik</h2><p>Pahami pola kehadiran dan unduh rekap yang siap digunakan.</p></div><div className="button-row"><Button variant="secondary" icon={<Printer size={17} />} onClick={() => window.print()} disabled={!canExportReport}>Cetak</Button><Button icon={<Download size={17} />} onClick={exportReport} disabled={!canExportReport}>Unduh CSV</Button></div></section>
    <div className="report-filter-bar"><div><CalendarDays size={17} /><span>Periode laporan</span><Select value={eventId} onChange={(event) => { setEventId(event.target.value); if (event.target.value !== 'all') setSelectedEventId(event.target.value); }} aria-label="Pilih acara untuk laporan"><option value="all">Semua acara</option>{events.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</Select></div><span>Data hingga {new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())}</span></div>
    <section className="report-kpis"><article><span className="stat-icon stat-icon--green"><BookOpenCheck size={21} /></span><div><p>Total entri</p><strong>{formatNumber(stats.entryCount)}</strong><small>catatan kehadiran</small></div></article><article><span className="stat-icon stat-icon--gold"><UsersRound size={21} /></span><div><p>Total orang hadir</p><strong>{formatNumber(stats.attendeeCount)}</strong><small>akumulasi seluruh entri</small></div></article><article><span className="stat-icon stat-icon--blue"><TrendingUp size={21} /></span><div><p>Rata-rata rombongan</p><strong>{(stats.attendeeCount / Math.max(stats.entryCount, 1)).toFixed(1)}</strong><small>orang per entri</small></div></article><article><span className="stat-icon stat-icon--purple"><Clock3 size={21} /></span><div><p>Jam tersibuk</p><strong>{peak?.attendees ? peak.hour : '—'}</strong><small>{peak?.attendees || 0} orang tercatat</small></div></article></section>
    {filtered.length ? <>
      <section className="report-grid report-grid--wide"><article className="panel"><header className="panel__header"><div><h3>Distribusi waktu kedatangan</h3><p>Jumlah orang hadir berdasarkan jam pencatatan</p></div><BarChart3 size={20} className="panel-heading-icon" /></header><div className="report-bar-chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={hourly.filter((item) => item.entries > 0)} margin={{ top: 15, left: -20, right: 5 }}><CartesianGrid vertical={false} stroke={chartGrid} strokeDasharray="4 4" /><XAxis dataKey="hour" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: isNativeAndroid ? '#687d93' : '#89938e' }} /><YAxis axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: isNativeAndroid ? '#687d93' : '#89938e' }} allowDecimals={false} /><Tooltip contentStyle={{ borderRadius: 12, border: `1px solid ${isNativeAndroid ? '#dfe8f1' : '#e3e9e4'}`, fontSize: 12 }} formatter={(value) => [Number(value), 'Orang hadir']} /><Bar dataKey="attendees" fill={chartPrimary} radius={[5, 5, 0, 0]} maxBarSize={42} /></BarChart></ResponsiveContainer></div></article>
      <article className="panel method-report"><header className="panel__header"><div><h3>Metode pencatatan</h3><p>Perbandingan sumber entri</p></div><PieChart size={20} className="panel-heading-icon" /></header><div className="donut-visual" style={{ background: `conic-gradient(${chartPrimary} 0 ${stats.staffCount / stats.entryCount * 100}%, ${chartSecondary} ${stats.staffCount / stats.entryCount * 100}% 100%)` }}><div><strong>{stats.entryCount}</strong><span>Total entri</span></div></div><div className="method-legend"><div><span><i className="green" />Input petugas</span><strong>{stats.staffCount}<small>{Math.round(stats.staffCount / stats.entryCount * 100)}%</small></strong></div><div><span><i className="gold" />Input mandiri</span><strong>{stats.selfCount}<small>{Math.round(stats.selfCount / stats.entryCount * 100)}%</small></strong></div></div></article></section>
      <section className="report-grid"><article className="panel"><header className="panel__header"><div><h3>Asal tamu / rombongan</h3><p>Berdasarkan akumulasi orang hadir</p></div></header><div className="origin-report-list">{originData.map((item, index) => <div key={item.name}><span className="origin-rank">{index + 1}</span><div><strong>{item.name}</strong><span>{item.entries} entri</span></div><div className="origin-bar"><i style={{ width: `${item.attendees / originData[0].attendees * 100}%`, background: chartColors[index] }} /></div><strong>{item.attendees}<small>orang</small></strong></div>)}</div></article>
      <article className="panel"><header className="panel__header"><div><h3>Kontribusi petugas</h3><p>Catatan yang dimasukkan oleh tim</p></div></header>{staffData.length ? <div className="staff-report-list">{staffData.slice(0, 5).map((item) => <div key={item.name}><Avatar name={item.name} /><div><strong>{item.name}</strong><span><UserCheck size={12} />{item.entries} entri dicatat</span></div><strong>{item.attendees}<small>orang hadir</small></strong></div>)}</div> : <EmptyState icon={<UserCheck size={25} />} title="Belum ada input petugas" description="Kontribusi petugas akan muncul di sini." />}</article></section>
      <section className="panel export-panel"><span className="export-panel__icon"><FileText size={25} /></span><div><h3>Butuh data untuk diolah lebih lanjut?</h3><p>Unduh rekap CSV lengkap dengan waktu, metode input, jumlah hadir, ucapan, dan ID transaksi.</p></div><Button variant="secondary" icon={<ArrowDownToLine size={17} />} onClick={exportReport} disabled={!canExportReport}>Ekspor {filtered.length} entri</Button></section>
    </> : <EmptyState icon={<BarChart3 size={28} />} title="Belum ada data untuk dianalisis" description="Laporan akan terbentuk setelah ada catatan kehadiran pada acara ini." />}
    <div className="report-generated"><Smartphone size={13} />Laporan dibuat dari data lokal yang tersedia · {formatTime(new Date().toISOString())} WIB</div>
  </div>;
}
