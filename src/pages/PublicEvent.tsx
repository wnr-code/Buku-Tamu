import { ArrowRight, CalendarDays, Check, CheckCircle2, CloudOff, Heart, LoaderCircle, MapPin, Minus, Plus, ShieldCheck, UsersRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { Button, Field, Input } from '../components/UI';
import { useApp } from '../context/AppContext';
import { db, getDeviceId } from '../lib/db';
import { formatDate, formatTime } from '../lib/format';
import { fetchPublicEvent, isSupabaseConfigured, pushOutboxItem } from '../lib/supabase';
import { queueGuest, syncPending } from '../lib/sync';
import { validateGuestDraft } from '../lib/validation';
import { resolveEventTheme, themeVariables } from '../lib/themes';
import { readPublicEventCache, removePublicEventCache, writePublicEventCache } from '../lib/public-event-cache';
import type { AppUser, EventItem, GuestDraft, PublicEventPayload } from '../types';

export default function PublicEvent() {
  const { slug = '' } = useParams();
  const { events, isDemo, refreshData, loading: appLoading } = useApp();
  const [event, setEvent] = useState<PublicEventPayload | EventItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [origin, setOrigin] = useState('');
  const [attendeeCount, setAttendeeCount] = useState(1);
  const [whatsapp, setWhatsapp] = useState('');
  const [wishes, setWishes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [queuedOffline, setQueuedOffline] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [coverFailed, setCoverFailed] = useState(false);
  const idempotencyKey = useRef(crypto.randomUUID());

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (appLoading) return;
      setLoading(true); setError('');
      try {
        if (isSupabaseConfigured) {
          try {
            const remote = await fetchPublicEvent(slug);
            writePublicEventCache(slug, remote);
            if (active) setEvent(remote);
          } catch (remoteError) {
            if (remoteError instanceof Error && remoteError.name === 'PublicEventUnavailable') {
              removePublicEventCache(slug);
              throw remoteError;
            }
            const cached = readPublicEventCache(slug);
            if (!cached) throw remoteError;
            if (active) setEvent(cached);
          }
        } else {
          const local = await db.events.where('publicSlug').equals(slug).first();
          const found = local || events.find((item) => item.publicSlug === slug);
          if (!found) throw new Error('Acara tidak ditemukan atau tautan sudah tidak berlaku.');
          if (active) setEvent(found);
        }
      } catch (loadError) { if (active) setError(loadError instanceof Error ? loadError.message : 'Acara tidak dapat dimuat.'); }
      finally { if (active) setLoading(false); }
    };
    void load();
    return () => { active = false; };
  }, [slug, events, isDemo, appLoading]);

  useEffect(() => { setCoverFailed(false); }, [event]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);

  useEffect(() => {
    if (!online || !event || isDemo) return;
    const scope = `public:${event.id}`;
    // Automatic reconnect retry; Background Sync is not required for this path.
    void syncPending(scope, pushOutboxItem, true).then((result) => {
      if (result.synced > 0 && result.remaining === 0) setQueuedOffline(false);
    });
  }, [online, event, isDemo]);

  const submit = async (formEvent: React.FormEvent) => {
    formEvent.preventDefault();
    if (!event) return;
    const draft: GuestDraft = { eventId: event.id, guestName: name, origin, attendeeCount, whatsapp, wishes, inputMethod: 'self', idempotencyKey: idempotencyKey.current };
    const validation = validateGuestDraft(draft);
    if (!validation.valid) { setErrors(validation.errors); return; }
    if (event.status === 'disabled' || event.status === 'completed' || event.status === 'archived' || !event.selfServiceEnabled) { setError('Input mandiri untuk acara ini sedang tidak tersedia.'); return; }
    setSubmitting(true); setError('');
    const publicUser: AppUser = { id: `public-${getDeviceId()}`, name: 'Tamu mandiri', email: '', initials: 'TM', role: 'staff' };
    const scope = isDemo && 'ownerId' in event ? event.ownerId : `public:${event.id}`;
    try {
      const entry = await queueGuest(draft, publicUser, scope);
      if (!navigator.onLine) setQueuedOffline(true);
      else if (isDemo) {
        await db.outbox.where('eventId').equals(event.id).and((item) => item.payload.id === entry.id).modify({ status: 'SYNCED' });
        await db.guests.update(entry.id, { syncStatus: 'SYNCED' });
        await refreshData();
      } else {
        const result = await syncPending(scope, pushOutboxItem, true);
        if (result.failed) setQueuedOffline(true);
      }
      setSubmitted(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (submitError) { setError(submitError instanceof Error ? submitError.message : 'Data belum dapat dikirim. Silakan coba kembali.'); }
    finally { setSubmitting(false); }
  };

  const reset = () => { setSubmitted(false); setQueuedOffline(false); setName(''); setOrigin(''); setAttendeeCount(1); setWhatsapp(''); setWishes(''); setErrors({}); idempotencyKey.current = crypto.randomUUID(); };

  if (loading) return <div className="public-loading"><Logo to="/" inverse /><LoaderCircle className="spin" size={28} /><p>Menyiapkan buku tamu acara...</p></div>;
  if (error && !event) return <div className="public-error-page"><Logo to="/" /><div><Heart size={30} /><h1>Buku tamu tidak tersedia</h1><p>{error}</p><Button variant="secondary" onClick={() => location.reload()}>Coba muat kembali</Button></div></div>;

  const photoUrl = event && 'photoUrl' in event ? event.photoUrl : undefined;
  const coverUrl = coverFailed ? undefined : photoUrl;
  const profiles = event?.profiles.filter((profile) => !('showOnPublicPage' in profile) || profile.showOnPublicPage).sort((a, b) => a.position - b.position) || [];
  const displayNames = profiles.length ? profiles.map((profile) => profile.name.split(' ')[0]).join(' & ') : event?.name;
  const activeTheme = resolveEventTheme(event?.themeId, event?.type, true);

  return <div className={`public-event-page theme-public theme-public--${activeTheme.motif}`} style={themeVariables(activeTheme)} data-theme={activeTheme.id}>
    <div className="theme-public__motif" aria-hidden="true"><i /><i /><i /></div>
    <header className="public-header"><Logo to={`/e/${slug}`} /><span><ShieldCheck size={14} />Buku tamu digital</span></header>
    <main className="public-main">
      <div className="public-ornament public-ornament--left">✦</div><div className="public-ornament public-ornament--right">✧</div>
      <section className="public-event-card">
        <div className="public-cover">{coverUrl ? <img src={coverUrl} alt={event?.name} onError={() => setCoverFailed(true)} /> : <div className="public-cover-placeholder"><Heart size={35} /><span>{event?.type}</span></div>}<div className="public-cover__overlay" /><div className="public-cover__content"><span className="public-event-type">BUKU TAMU · {event?.type.toUpperCase()}</span><h1>{displayNames}</h1><p>{event?.organizer}</p></div></div>
        {submitted ? <div className="public-success"><span className="success-seal"><Check size={35} /></span><p className="public-eyebrow">TERIMA KASIH</p><h2>Kehadiran Anda sangat berarti</h2><p>Terima kasih, <strong>{name}</strong>. {queuedOffline ? 'Catatan Anda sudah tersimpan di perangkat ini.' : 'Catatan kehadiran dan doa Anda telah tercatat.'}</p><div className="success-summary"><div><UsersRound size={20} /><span>Jumlah hadir<strong>{attendeeCount} orang</strong></span></div><div><CheckCircle2 size={20} /><span>Status<strong>{queuedOffline ? 'Menunggu sinkronisasi' : isDemo ? 'Tersimpan lokal · Demo' : 'Berhasil dikirim'}</strong></span></div></div>{queuedOffline && <div className="offline-confirmation"><CloudOff size={18} /><p>Perangkat sedang offline atau server belum dapat dihubungi. Jangan tutup halaman terlalu cepat; data akan dikirim saat koneksi pulih menggunakan ID transaksi yang sama.</p></div>}<p className="success-note">Semoga kehadiran dan doa baik Anda menjadi keberkahan untuk kami.</p><Button variant="secondary" onClick={reset}>Kirim tanggapan untuk tamu lain<ArrowRight size={16} /></Button></div> : <>
          <div className="public-event-info"><div><CalendarDays size={18} /><span><strong>{event ? formatDate(event.startsAt, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''}</strong><small>Pukul {event ? formatTime(event.startsAt) : ''} WIB</small></span></div><i /><div><MapPin size={18} /><span><strong>{event?.location}</strong><small>Lokasi acara</small></span></div></div>
          <div className="public-form-section"><div className="public-welcome"><span>✦</span><h2>Selamat datang</h2><p>Mohon isi buku tamu untuk mengonfirmasi kehadiran Anda. Setiap doa dan sambutan sangat kami hargai.</p></div>
            {error && <div className="public-error" role="alert">{error}</div>}
            {!online && <div className="public-offline"><CloudOff size={16} /><span>Anda offline. Formulir akan disimpan di perangkat ini untuk dikirim nanti.</span></div>}
            <form onSubmit={submit} className="public-guest-form">
              <Field label="Nama Anda / rombongan" required error={errors.guestName}><Input autoFocus value={name} onChange={(change) => setName(change.target.value)} placeholder="Tuliskan nama lengkap atau nama keluarga" maxLength={120} autoComplete="name" /></Field>
              <Field label="Asal / kelompok keluarga" hint="Opsional" error={errors.origin}><Input value={origin} onChange={(change) => setOrigin(change.target.value)} placeholder="Contoh: Keluarga mempelai perempuan" maxLength={120} /></Field>
              <Field label="Berapa orang yang hadir?" required error={errors.attendeeCount}><div className="public-number-stepper"><button type="button" onClick={() => setAttendeeCount((count) => Math.max(1, count - 1))} aria-label="Kurangi jumlah"><Minus size={18} /></button><div><strong>{attendeeCount}</strong><span>orang</span></div><button type="button" onClick={() => setAttendeeCount((count) => Math.min(100, count + 1))} aria-label="Tambah jumlah"><Plus size={18} /></button></div><input type="hidden" name="attendeeCount" value={attendeeCount} /></Field>
              <Field label="Nomor WhatsApp" hint="Opsional · tidak ditampilkan kepada tamu lain" error={errors.whatsapp}><Input type="tel" value={whatsapp} onChange={(change) => setWhatsapp(change.target.value)} placeholder="+62 812 3456 7890" autoComplete="tel" /></Field>
              <Field label="Ucapan & doa" hint={`Opsional · ${wishes.length}/1.000`} error={errors.wishes}><textarea className="input textarea public-wishes" value={wishes} onChange={(change) => setWishes(change.target.value)} placeholder="Tuliskan doa dan ucapan terbaik Anda..." rows={4} maxLength={1000} /></Field>
              <Button type="submit" size="lg" loading={submitting} className="public-submit">{online ? 'Kirim konfirmasi kehadiran' : 'Simpan & kirim saat online'}<ArrowRight size={18} /></Button>
              <p className="public-privacy"><ShieldCheck size={13} />Data Anda hanya digunakan untuk keperluan buku tamu acara ini.<br />Anda tidak dapat melihat data tamu lain.</p>
            </form>
          </div>
        </>}
      </section>
      <footer className="public-footer"><Heart size={13} /><span>Dibuat dengan penuh arti menggunakan</span><Link to="/">bukutamu.</Link></footer>
    </main>
  </div>;
}
