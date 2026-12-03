import { ArrowLeft, ArrowRight, BookOpenCheck, CalendarDays, Check, CheckCircle2, CloudOff, Heart, LoaderCircle, MapPin, Minus, Plus, RefreshCw, ShieldCheck, UsersRound } from '../icons';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { Button, Field, Input } from '../components/UI';
import { useApp } from '../context/AppContext';
import { db, getDeviceId } from '../lib/db';
import { formatDate, formatTime } from '../lib/format';
import { getGuestFormProfile, isInstitutionType } from '../lib/guest-form';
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
  const [formStep, setFormStep] = useState<1 | 2>(1);
  const [name, setName] = useState('');
  const [origin, setOrigin] = useState('');
  const [visitPurpose, setVisitPurpose] = useState('');
  const [attendeeCount, setAttendeeCount] = useState(1);
  const [whatsapp, setWhatsapp] = useState('');
  const [wishes, setWishes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [queuedOffline, setQueuedOffline] = useState(false);
  const [quotaBlocked, setQuotaBlocked] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [coverFailed, setCoverFailed] = useState(false);
  const idempotencyKey = useRef(crypto.randomUUID());
  const formTopRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setEvent(null); setFormStep(1); setName(''); setOrigin(''); setVisitPurpose(''); setAttendeeCount(1);
    setWhatsapp(''); setWishes(''); setErrors({}); setSubmitted(false); setQueuedOffline(false); setQuotaBlocked(false);
    idempotencyKey.current = crypto.randomUUID();
  }, [slug]);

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
          if (!found) throw new Error('Buku tamu tidak ditemukan atau tautan sudah tidak berlaku.');
          if (active) setEvent(found);
        }
      } catch (loadError) { if (active) setError(loadError instanceof Error ? loadError.message : 'Buku tamu tidak dapat dimuat.'); }
      finally { if (active) setLoading(false); }
    };
    void load();
    return () => { active = false; };
  }, [slug, events, isDemo, appLoading]);

  useEffect(() => { setCoverFailed(false); }, [event]);

  useEffect(() => {
    if (!event || window.location.hash !== '#formulir') return;
    const timer = window.setTimeout(() => formTopRef.current?.scrollIntoView({ block: 'start' }), 100);
    return () => window.clearTimeout(timer);
  }, [event]);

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
      if (result.synced > 0 && result.remaining === 0) {
        setQueuedOffline(false);
        setQuotaBlocked(false);
      } else if (result.quotaBlocked > 0) {
        setQueuedOffline(true);
        setQuotaBlocked(true);
      }
    });
  }, [online, event, isDemo]);

  const scrollToForm = () => {
    window.requestAnimationFrame(() => formTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const goToPurpose = () => {
    if (!event) return;
    const validation = validateGuestDraft({ eventId: event.id, guestName: name, origin, attendeeCount, inputMethod: 'self' });
    setErrors(validation.errors);
    if (!validation.valid) return;
    setError(''); setFormStep(2); scrollToForm();
  };

  const retryQueuedSubmission = async () => {
    if (!event || isDemo || !navigator.onLine || retrying) return;
    setRetrying(true);
    try {
      const scope = `public:${event.id}`;
      const result = await syncPending(scope, pushOutboxItem, true, true);
      const stillQueued = result.remaining > 0 || result.failed > 0;
      setQueuedOffline(stillQueued);
      setQuotaBlocked(result.quotaBlocked > 0);
      if (!stillQueued) setError('');
    } catch (retryError) {
      setError(retryError instanceof Error ? retryError.message : 'Sinkronisasi belum berhasil. Catatan lokal tetap tersimpan.');
    } finally { setRetrying(false); }
  };

  const submit = async (formEvent: React.FormEvent) => {
    formEvent.preventDefault();
    if (!event) return;
    if (formStep === 1) { goToPurpose(); return; }
    if (!visitPurpose) { setErrors((current) => ({ ...current, visitPurpose: 'Pilih satu tujuan kunjungan untuk melanjutkan.' })); return; }
    const draft: GuestDraft = { eventId: event.id, guestName: name, origin, visitPurpose, attendeeCount, whatsapp, wishes, inputMethod: 'self', idempotencyKey: idempotencyKey.current };
    const validation = validateGuestDraft(draft);
    if (!validation.valid) {
      setErrors(validation.errors);
      if (validation.errors.guestName || validation.errors.origin || validation.errors.attendeeCount) setFormStep(1);
      return;
    }
    if (event.status !== 'active' || !event.selfServiceEnabled) { setError('Input mandiri untuk buku tamu ini sedang tidak tersedia. Silakan hubungi petugas.'); return; }
    setSubmitting(true); setError(''); setQueuedOffline(false); setQuotaBlocked(false);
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
        if (result.failed || result.remaining > 0) setQueuedOffline(true);
        setQuotaBlocked(result.quotaBlocked > 0);
      }
      setSubmitted(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (submitError) { setError(submitError instanceof Error ? submitError.message : 'Data belum dapat dikirim. Silakan coba kembali.'); }
    finally { setSubmitting(false); }
  };

  const reset = () => {
    setSubmitted(false); setQueuedOffline(false); setQuotaBlocked(false); setFormStep(1); setName(''); setOrigin(''); setVisitPurpose('');
    setAttendeeCount(1); setWhatsapp(''); setWishes(''); setErrors({}); setError('');
    idempotencyKey.current = crypto.randomUUID();
  };

  if (loading) return <div className="public-loading"><Logo to="/" inverse /><LoaderCircle className="spin" size={28} /><p>Menyiapkan buku tamu...</p></div>;
  if (!event) return <div className="public-error-page"><Logo to="/" /><div><BookOpenCheck size={34} /><h1>Buku tamu tidak tersedia</h1><p>{error || 'Buku tamu tidak ditemukan atau tautan sudah tidak berlaku.'}</p><Button variant="secondary" onClick={() => location.reload()}>Coba muat kembali</Button></div></div>;

  const photoUrl = 'photoUrl' in event ? event.photoUrl : undefined;
  const coverUrl = coverFailed ? undefined : photoUrl;
  const profiles = event.profiles.filter((profile) => !('showOnPublicPage' in profile) || profile.showOnPublicPage).sort((a, b) => a.position - b.position);
  const displayNames = profiles.length ? profiles.map((profile) => profile.name.split(' ')[0]).join(' & ') : event.name;
  const activeTheme = resolveEventTheme(event.themeId, event.type, true);
  const formProfile = getGuestFormProfile(event.type);

  return <div className={`public-event-page theme-public theme-public--${activeTheme.motif}`} style={themeVariables(activeTheme)} data-theme={activeTheme.id}>
    <div className="theme-public__motif" aria-hidden="true"><i /><i /><i /></div>
    <header className="public-header"><Logo to={`/e/${slug}`} /><span><ShieldCheck size={15} />Tanpa login · ±1 menit</span></header>
    <main className="public-main">
      <div className="public-ornament public-ornament--left" aria-hidden="true">✦</div><div className="public-ornament public-ornament--right" aria-hidden="true">✧</div>
      <section className="public-event-card">
        <div className="public-cover">{coverUrl ? <img src={coverUrl} alt={event.name} onError={() => setCoverFailed(true)} /> : <div className="public-cover-placeholder">{isInstitutionType(event.type) ? <BookOpenCheck size={38} /> : <Heart size={35} />}</div>}<div className="public-cover__overlay" /><div className="public-cover__content"><span className="public-event-type">BUKU TAMU DIGITAL · {event.type.toUpperCase()}</span><h1>{displayNames}</h1><p>{event.organizer}</p></div></div>
        {submitted ? <div className="public-success" aria-live="polite"><span className={`success-seal ${queuedOffline ? 'success-seal--pending' : ''}`}>{queuedOffline ? <CloudOff size={32} /> : <Check size={35} />}</span><p className="public-eyebrow">{quotaBlocked ? 'KUOTA PENUH · BELUM TERKIRIM' : queuedOffline ? 'MENUNGGU PENGIRIMAN' : isDemo ? 'MODE DEMO · LOKAL' : 'KONFIRMASI BERHASIL'}</p><h2>{quotaBlocked ? 'Kuota tamu acara sedang penuh' : queuedOffline ? 'Konfirmasi tersimpan di perangkat' : isDemo ? 'Catatan tersimpan di mode demo' : 'Kehadiran Anda sudah tercatat'}</h2><p>Terima kasih, <strong>{name}</strong>. {quotaBlocked ? 'Data belum masuk ke buku tamu. Antrean tetap tersimpan di perangkat ini; pemilik acara perlu menambah kuota sebelum pengiriman ulang.' : queuedOffline ? 'Pengiriman belum terkonfirmasi. Catatan tersimpan di perangkat ini dan akan dikirim saat koneksi tersedia.' : isDemo ? 'Catatan ini hanya contoh lokal mode demo dan tidak dikirim ke server.' : 'Data kunjungan Anda telah dikonfirmasi.'}</p><div className="success-summary"><div><CheckCircle2 size={20} /><span>Tujuan kunjungan<strong>{visitPurpose}</strong></span></div><div><UsersRound size={20} /><span>Jumlah hadir<strong>{attendeeCount} orang</strong></span></div><div><ShieldCheck size={20} /><span>Status<strong>{quotaBlocked ? 'Kuota penuh · belum terkirim' : queuedOffline ? 'Menunggu sinkronisasi' : isDemo ? 'Tersimpan lokal · Demo' : 'Berhasil dikirim'}</strong></span></div></div>{queuedOffline && <div className="offline-confirmation"><CloudOff size={19} /><p>{quotaBlocked ? 'Kuota tamu acara sudah habis. Data tidak dihapus. Pemilik acara perlu menambah kuota; setelah itu coba kirim ulang dari perangkat ini.' : 'Perangkat offline atau server belum merespons. Data tetap tersimpan di antrean lokal dan dapat dikirim ulang dengan ID transaksi yang sama.'}</p></div>}{error && <div className="public-error" role="status">{error}</div>}{queuedOffline && !isDemo && <Button variant="secondary" loading={retrying} disabled={!online} icon={<RefreshCw size={16} />} onClick={() => void retryQueuedSubmission()}>{online ? 'Coba kirim ulang' : 'Menunggu koneksi'}</Button>}<p className="success-note">{queuedOffline ? 'Belum ada konfirmasi server. Gunakan perangkat yang sama untuk mencoba kembali.' : isDemo ? 'Mode demo: catatan hanya tersimpan lokal dan tidak masuk ke server.' : 'Anda dapat menutup halaman ini setelah status berhasil dikirim.'}</p><Button variant="secondary" onClick={reset}>Catat tamu berikutnya<ArrowRight size={16} /></Button></div> : <>
          <div className="public-event-info"><div><CalendarDays size={19} /><span><strong>{formatDate(event.startsAt, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</strong><small>Pukul {formatTime(event.startsAt)} WIB</small></span></div><div><MapPin size={19} /><span><strong>{event.location || 'Lokasi akan diinformasikan petugas'}</strong><small>Lokasi acara / layanan</small></span></div></div>
          <div className="public-form-section" id="formulir" ref={formTopRef}><div className="public-welcome"><span className="public-welcome__icon"><BookOpenCheck size={23} /></span><div><p className="public-eyebrow">FORMULIR PENGUNJUNG</p><h2>Selamat datang</h2><p>{formProfile.welcomeText}</p></div></div>
            <div className="public-progress" aria-label={`Langkah ${formStep} dari 2`}><div className="active"><i>{formStep === 2 ? <Check size={13} /> : '1'}</i><span>Data diri</span></div><b /><div className={formStep === 2 ? 'active' : ''}><i>2</i><span>Tujuan & kirim</span></div></div>
            {error && <div className="public-error" role="alert">{error}</div>}
            {!online && <div className="public-offline"><CloudOff size={18} /><span><strong>Anda sedang offline.</strong> Formulir tetap dapat diisi dan akan disimpan di perangkat ini untuk dikirim nanti.</span></div>}
            <form onSubmit={submit} className="public-guest-form" noValidate>
              {formStep === 1 ? <div className="public-form-step">
                <Field label={formProfile.nameLabel} required hint={formProfile.nameHint} error={errors.guestName}><Input name="guestName" autoFocus value={name} onChange={(change) => { setName(change.target.value); setErrors((current) => ({ ...current, guestName: '' })); }} placeholder={formProfile.namePlaceholder} maxLength={120} autoComplete="name" enterKeyHint="next" aria-invalid={Boolean(errors.guestName)} /></Field>
                <Field label={formProfile.originLabel} hint={formProfile.originHint} error={errors.origin}><Input name="origin" value={origin} onChange={(change) => setOrigin(change.target.value)} placeholder={formProfile.originPlaceholder} maxLength={120} autoComplete="organization" enterKeyHint="next" /></Field>
                <Field label="Berapa orang yang hadir?" required hint="Termasuk Anda. Jika datang sendiri, biarkan 1 orang." error={errors.attendeeCount}><div className="public-number-stepper"><button type="button" disabled={attendeeCount <= 1} onClick={() => setAttendeeCount((count) => Math.max(1, count - 1))} aria-label="Kurangi jumlah"><Minus size={20} /></button><div><strong>{attendeeCount}</strong><span>orang</span></div><button type="button" disabled={attendeeCount >= 100} onClick={() => setAttendeeCount((count) => Math.min(100, count + 1))} aria-label="Tambah jumlah"><Plus size={20} /></button></div><input type="hidden" name="attendeeCount" value={attendeeCount} /></Field>
                <Button type="submit" size="lg" className="public-submit public-next">Lanjut pilih tujuan<ArrowRight size={19} /></Button>
              </div> : <div className="public-form-step">
                <fieldset className={`public-purpose ${errors.visitPurpose ? 'public-purpose--error' : ''}`} aria-describedby="purpose-hint"><legend>{formProfile.purposeLabel}<em> *</em></legend><p id="purpose-hint">{formProfile.purposeHint}</p><div className="public-purpose-options">{formProfile.purposes.map((option) => <label className={`public-purpose-option ${visitPurpose === option.label ? 'selected' : ''}`} key={option.label}><input type="radio" name="visitPurpose" value={option.label} checked={visitPurpose === option.label} onChange={() => { setVisitPurpose(option.label); setErrors((current) => ({ ...current, visitPurpose: '' })); }} /><span className="public-purpose-option__check"><Check size={16} /></span><span><strong>{option.label}</strong><small>{option.description}</small></span></label>)}</div>{errors.visitPurpose && <div className="public-field-error" role="alert">{errors.visitPurpose}</div>}</fieldset>
                <details className="public-optional-details"><summary><span><Plus size={18} />Tambahkan kontak atau pesan</span><small>Opsional</small></summary><div className="public-optional-details__fields"><Field label="Nomor WhatsApp" hint="Opsional. Hanya terlihat oleh pengelola, tidak ditampilkan kepada tamu lain." error={errors.whatsapp}><Input name="whatsapp" type="tel" inputMode="tel" value={whatsapp} onChange={(change) => setWhatsapp(change.target.value)} placeholder="Contoh: +62 812 3456 7890" autoComplete="tel" /></Field><Field label={formProfile.messageLabel} hint={`${formProfile.messageHint} · ${wishes.length}/1.000`} error={errors.wishes}><textarea name="wishes" className="input textarea public-wishes" value={wishes} onChange={(change) => setWishes(change.target.value)} placeholder={formProfile.messagePlaceholder} rows={4} maxLength={1000} /></Field></div></details>
                <div className="public-review"><span><CheckCircle2 size={18} /></span><div><small>KONFIRMASI DATA</small><strong>{name} · {attendeeCount} orang</strong><p>{visitPurpose || 'Pilih tujuan kunjungan di atas'}</p></div></div>
                <div className="public-form-actions"><Button type="button" variant="secondary" size="lg" className="public-back" onClick={() => { setFormStep(1); setErrors({}); scrollToForm(); }}><ArrowLeft size={18} />Kembali</Button><Button type="submit" size="lg" loading={submitting} className="public-submit">{online ? 'Kirim konfirmasi' : 'Simpan & kirim nanti'}<ArrowRight size={18} /></Button></div>
              </div>}
              <p className="public-privacy"><ShieldCheck size={15} /><span>Data hanya digunakan untuk buku tamu ini. Tamu lain tidak dapat melihat data Anda.</span></p>
            </form>
          </div>
        </>}
      </section>
      <footer className="public-footer"><ShieldCheck size={13} /><span>Buku Tamu Digital · Mobile First · Offline Ready</span><Link to="/">bukutamu.</Link></footer>
    </main>
  </div>;
}
