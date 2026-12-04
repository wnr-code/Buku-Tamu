import { CalendarDays, Check, CheckCircle2, ChevronDown, ChevronRight, Copy, Download, ExternalLink, ImagePlus, Link2, Minus, Plus, QrCode, Trash2, UsersRound } from '../icons';
import { useEffect, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { Link } from 'react-router-dom';
import { useApp, type CreateEventInput } from '../context/AppContext';
import { db } from '../lib/db';
import { formatDate } from '../lib/format';
import { EVENT_TYPE_GROUPS, getGuestFormProfile, isInstitutionType } from '../lib/guest-form';
import { storeMediaFile } from '../lib/media';
import { validateGuestDraft } from '../lib/validation';
import { resolveEventTheme, themeVariables } from '../lib/themes';
import type { EventItem, EventType, GuestEntry } from '../types';
import { Avatar, Badge, Button, Field, Input, Modal, Select, Toggle } from './UI';
import { publicGuestPageUrl } from '../lib/public-links';

export function GuestFormModal({ open, onClose, entry }: { open: boolean; onClose: () => void; entry?: GuestEntry | null }) {
  const { selectedEvent, events, addGuest, updateGuest, notify, isDemo, getEventPermissions } = useApp();
  const isNativeAndroid = typeof document !== 'undefined'
    && document.documentElement.dataset.appPlatform === 'android';
  const [eventId, setEventId] = useState(selectedEvent?.id || '');
  const [guestName, setGuestName] = useState('');
  const [origin, setOrigin] = useState('');
  const [visitPurpose, setVisitPurpose] = useState('');
  const [attendeeCount, setAttendeeCount] = useState(1);
  const [whatsapp, setWhatsapp] = useState('');
  const [wishes, setWishes] = useState('');
  const [staffNotes, setStaffNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const idempotencyKey = useRef<string>(crypto.randomUUID());
  const writableEvents = events.filter((event) => getEventPermissions(event.id).manageGuests);

  useEffect(() => {
    if (!open) return;
    idempotencyKey.current = entry?.idempotencyKey || crypto.randomUUID();
    setEventId(entry?.eventId || selectedEvent?.id || events[0]?.id || '');
    setGuestName(entry?.guestName || '');
    setOrigin(entry?.origin || '');
    setVisitPurpose(entry?.visitPurpose || '');
    setAttendeeCount(entry?.attendeeCount || 1);
    setWhatsapp(entry?.whatsapp || '');
    setWishes(entry?.wishes || '');
    setStaffNotes(entry?.staffNotes || '');
    setErrors({});
  }, [open, entry, selectedEvent?.id, events]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const draft = { eventId, guestName, origin, visitPurpose, attendeeCount, whatsapp, wishes, staffNotes, inputMethod: 'staff' as const, idempotencyKey: idempotencyKey.current };
    const validation = validateGuestDraft(draft);
    if (!validation.valid) { setErrors(validation.errors); return; }
    if (!getEventPermissions(eventId).manageGuests) { notify('Akses hanya-baca', 'Anda tidak dapat mengubah tamu pada acara ini.', 'error'); return; }
    setSubmitting(true);
    try {
      if (entry) await updateGuest(entry.id, { guestName, origin, visitPurpose: visitPurpose || undefined, attendeeCount, whatsapp: whatsapp || undefined, wishes: wishes || undefined, staffNotes: staffNotes || undefined });
      else await addGuest(draft);
      notify(entry ? 'Perubahan tamu disimpan' : 'Tamu berhasil dicatat', isDemo ? `${guestName} · ${attendeeCount} orang · tersimpan lokal dalam mode pratinjau.` : `${guestName} · ${attendeeCount} orang.`);
      onClose();
    } catch (error) {
      notify('Catatan belum tersimpan', error instanceof Error ? error.message : 'Coba kembali.', 'error');
    } finally { setSubmitting(false); }
  };

  const receptionEvent = events.find((item) => item.id === eventId) || selectedEvent;
  const receptionTheme = resolveEventTheme(receptionEvent?.themeId, receptionEvent?.type, true);
  const formProfile = getGuestFormProfile(receptionEvent?.type);
  return <Modal open={open} onClose={onClose} title={entry ? 'Edit catatan tamu' : 'Catat tamu baru'} description={entry ? `ID transaksi: ${entry.id.slice(0, 8).toUpperCase()}` : 'Catat kehadiran tamu atau rombongan yang datang.'} size="lg">
    <div className="themed-checkin" style={themeVariables(receptionTheme)}>
      <div className="themed-checkin__context"><span><CheckCircle2 size={16} />{receptionTheme.name}</span><small>Tampilan penerimaan · fungsi pencatatan tetap standar</small></div>
    <form onSubmit={submit} className="form-stack">
      {isNativeAndroid ? <>
        <div className="guest-entry-core">
          <Field label={formProfile.nameLabel} required error={errors.guestName} className="guest-entry-name">
            <Input autoFocus value={guestName} onChange={(event) => setGuestName(event.target.value)} placeholder={formProfile.namePlaceholder} maxLength={120} autoComplete="name" />
          </Field>
          <div className="guest-entry-core__controls">
            <Field label="Acara / layanan" required><Select value={eventId} onChange={(event) => { setEventId(event.target.value); setVisitPurpose(''); }} disabled={Boolean(entry)}>{writableEvents.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</Select></Field>
            <Field label="Jumlah orang hadir" required error={errors.attendeeCount}>
              <div className="number-stepper"><button type="button" onClick={() => setAttendeeCount((count) => Math.max(1, count - 1))} aria-label="Kurangi jumlah"><Minus size={17} /></button><input type="number" min="1" max="100" value={attendeeCount} onChange={(event) => setAttendeeCount(Number(event.target.value))} aria-label="Jumlah orang hadir" /><button type="button" onClick={() => setAttendeeCount((count) => Math.min(100, count + 1))} aria-label="Tambah jumlah"><Plus size={17} /></button></div>
            </Field>
          </div>
        </div>
        <details className="guest-extra-fields" open={Boolean(entry && (entry.origin || entry.visitPurpose || entry.whatsapp || entry.wishes || entry.staffNotes))}>
          <summary><span><strong>Detail tambahan</strong><small>Asal, tujuan, kontak, ucapan, dan catatan</small></span><ChevronDown size={18} aria-hidden="true" /></summary>
          <div className="form-grid form-grid--2 guest-extra-fields__grid">
            <Field label={formProfile.originLabel} hint="Opsional" error={errors.origin}><Input value={origin} onChange={(event) => setOrigin(event.target.value)} placeholder={formProfile.originPlaceholder} maxLength={120} /></Field>
            <Field label="Nomor WhatsApp" hint="Opsional" error={errors.whatsapp}><Input type="tel" value={whatsapp} onChange={(event) => setWhatsapp(event.target.value)} placeholder="+62 812 3456 7890" /></Field>
            <Field label={formProfile.purposeLabel} hint="Opsional untuk input petugas" error={errors.visitPurpose} className="form-grid__full"><Select value={visitPurpose} onChange={(event) => setVisitPurpose(event.target.value)} aria-label={formProfile.purposeLabel}><option value="">Pilih tujuan kunjungan</option>{formProfile.purposes.map((option) => <option key={option.label} value={option.label}>{option.label}</option>)}{visitPurpose && !formProfile.purposes.some((option) => option.label === visitPurpose) && <option value={visitPurpose}>{visitPurpose}</option>}</Select></Field>
            <Field label="Ucapan / doa" hint={`${wishes.length}/1.000`} error={errors.wishes} className="form-grid__full"><textarea className="input textarea" value={wishes} onChange={(event) => setWishes(event.target.value)} placeholder="Tuliskan ucapan atau doa dari tamu (opsional)" rows={3} maxLength={1000} /></Field>
            <Field label="Catatan petugas" hint="Hanya terlihat oleh pemilik dan petugas" error={errors.staffNotes} className="form-grid__full"><textarea className="input textarea" value={staffNotes} onChange={(event) => setStaffNotes(event.target.value)} placeholder="Catatan internal (opsional)" rows={2} maxLength={1000} /></Field>
          </div>
        </details>
      </> : <div className="form-grid form-grid--2">
        <Field label={formProfile.nameLabel} required error={errors.guestName} className="form-grid__full">
          <Input autoFocus value={guestName} onChange={(event) => setGuestName(event.target.value)} placeholder={formProfile.namePlaceholder} maxLength={120} autoComplete="name" />
        </Field>
        <Field label="Acara / layanan" required><Select value={eventId} onChange={(event) => { setEventId(event.target.value); setVisitPurpose(''); }} disabled={Boolean(entry)}>{writableEvents.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</Select></Field>
        <Field label={formProfile.originLabel} hint="Opsional" error={errors.origin}><Input value={origin} onChange={(event) => setOrigin(event.target.value)} placeholder={formProfile.originPlaceholder} maxLength={120} /></Field>
        <Field label={formProfile.purposeLabel} hint="Opsional untuk input petugas" error={errors.visitPurpose} className="form-grid__full"><Select value={visitPurpose} onChange={(event) => setVisitPurpose(event.target.value)} aria-label={formProfile.purposeLabel}><option value="">Pilih tujuan kunjungan</option>{formProfile.purposes.map((option) => <option key={option.label} value={option.label}>{option.label}</option>)}{visitPurpose && !formProfile.purposes.some((option) => option.label === visitPurpose) && <option value={visitPurpose}>{visitPurpose}</option>}</Select></Field>
        <Field label="Jumlah orang hadir" required error={errors.attendeeCount}>
          <div className="number-stepper"><button type="button" onClick={() => setAttendeeCount((count) => Math.max(1, count - 1))} aria-label="Kurangi jumlah"><Minus size={17} /></button><input type="number" min="1" max="100" value={attendeeCount} onChange={(event) => setAttendeeCount(Number(event.target.value))} aria-label="Jumlah orang hadir" /><button type="button" onClick={() => setAttendeeCount((count) => Math.min(100, count + 1))} aria-label="Tambah jumlah"><Plus size={17} /></button></div>
        </Field>
        <Field label="Nomor WhatsApp" hint="Opsional" error={errors.whatsapp}><Input type="tel" value={whatsapp} onChange={(event) => setWhatsapp(event.target.value)} placeholder="+62 812 3456 7890" /></Field>
        <Field label="Ucapan / doa" hint={`${wishes.length}/1.000`} error={errors.wishes} className="form-grid__full"><textarea className="input textarea" value={wishes} onChange={(event) => setWishes(event.target.value)} placeholder="Tuliskan ucapan atau doa dari tamu (opsional)" rows={3} maxLength={1000} /></Field>
        <Field label="Catatan petugas" hint="Hanya terlihat oleh pemilik dan petugas" error={errors.staffNotes} className="form-grid__full"><textarea className="input textarea" value={staffNotes} onChange={(event) => setStaffNotes(event.target.value)} placeholder="Catatan internal (opsional)" rows={2} maxLength={1000} /></Field>
      </div>}
      <div className="form-note"><Check size={16} /><span>Setiap catatan memperoleh ID transaksi unik untuk mencegah duplikasi saat sinkronisasi.</span></div>
      <footer className="modal__footer"><Button type="button" variant="ghost" onClick={onClose}>Batal</Button><Button type="submit" loading={submitting} icon={<Plus size={18} />}>{entry ? 'Simpan perubahan' : 'Catat kehadiran'}</Button></footer>
    </form>
    </div>
  </Modal>;
}

export function QrModal({ event, open, onClose }: { event: EventItem | null; open: boolean; onClose: () => void }) {
  const { notify } = useApp();
  if (!event) return null;
  const url = publicGuestPageUrl(event.publicSlug, '#formulir');
  const copy = async () => {
    await navigator.clipboard.writeText(url);
    notify('Tautan disalin', 'Tautan halaman tamu siap dibagikan.');
  };
  const download = () => {
    const canvas = document.querySelector<HTMLCanvasElement>('.qr-modal canvas');
    if (!canvas) return;
    const anchor = document.createElement('a');
    anchor.href = canvas.toDataURL('image/png');
    anchor.download = `qr-${event.publicSlug}.png`;
    anchor.click();
  };
  const theme = resolveEventTheme(event.themeId, event.type, true);
  return <Modal open={open} onClose={onClose} title="Bagikan buku tamu" description="Tamu dapat mengisi tanpa membuat akun." size="sm">
    <div className="qr-modal qr-modal--themed" style={themeVariables(theme)}>
      <div className="qr-theme-label"><span>{theme.name}</span><Link to="/app/themes">Ganti tema</Link></div>
      <div className="qr-modal__event"><Avatar name={event.name} src={event.photoUrl} square /><div><strong>{event.name}</strong><span>{formatDate(event.startsAt)}</span></div></div>
      <div className="qr-code" data-qr-value={url}><QRCodeCanvas value={url} size={210} level="H" marginSize={2} bgColor="#ffffff" fgColor="#173f35" role="img" aria-label={`Kode QR halaman tamu ${event.name}: ${url}`} /></div>
      <div className="qr-modal__link"><Link2 size={16} /><span>{url.replace(/^https?:\/\//, '')}</span><button onClick={copy} aria-label="Salin tautan"><Copy size={16} /></button></div>
      <p>Pindai kode ini menggunakan kamera ponsel. Pastikan status acara aktif dan input mandiri diizinkan.</p>
      <div className="qr-modal__actions"><Button variant="secondary" icon={<Download size={17} />} onClick={download}>Unduh QR</Button><a href={url} target="_blank" rel="noreferrer" className="button button--primary button--md"><ExternalLink size={17} />Buka halaman</a></div>
    </div>
  </Modal>;
}

export function CreateEventModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { addEvent, user, notify } = useApp();
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<EventType>('Pernikahan');
  const [organizer, setOrganizer] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [selfServiceEnabled, setSelfServiceEnabled] = useState(true);
  const [profileOne, setProfileOne] = useState('');
  const [profileTwo, setProfileTwo] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoMediaId, setPhotoMediaId] = useState<string>();
  const [photoError, setPhotoError] = useState('');
  const [profileOneMedia, setProfileOneMedia] = useState<{ id: string; url: string } | null>(null);
  const [profileTwoMedia, setProfileTwoMedia] = useState<{ id: string; url: string } | null>(null);

  useEffect(() => {
    if (open) { setStep(1); setName(''); setOrganizer(''); setStartsAt(''); setLocation(''); setDescription(''); setProfileOne(''); setProfileTwo(''); setPhotoUrl(''); setPhotoMediaId(undefined); setPhotoError(''); setProfileOneMedia(null); setProfileTwoMedia(null); }
  }, [open]);

  const upload = async (file?: File) => {
    if (!file || !user) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setPhotoError('Gunakan format JPG, PNG, atau WebP.'); return; }
    if (file.size > 2 * 1024 * 1024) { setPhotoError('Ukuran foto maksimal 2 MB.'); return; }
    if (photoMediaId) await db.media.delete(photoMediaId);
    const id = crypto.randomUUID();
    await db.media.add({ id, ownerId: user.id, eventId: 'pending', blob: file, createdAt: new Date().toISOString() });
    setPhotoMediaId(id);
    setPhotoUrl(URL.createObjectURL(file));
    setPhotoError('');
  };

  const uploadProfile = async (file: File | undefined, target: 'one' | 'two') => {
    if (!file || !user) return;
    try {
      const media = await storeMediaFile(file, user.id);
      if (target === 'one') setProfileOneMedia(media); else setProfileTwoMedia(media);
    } catch (error) { setPhotoError(error instanceof Error ? error.message : 'Foto tidak valid.'); }
  };

  const next = () => {
    if (!name.trim() || !startsAt) { notify('Lengkapi informasi utama', 'Nama acara/layanan dan tanggal wajib diisi.', 'error'); return; }
    setStep(2);
  };
  const submit = async () => {
    setSaving(true);
    const profiles = isInstitutionType(type) ? [] : type === 'Pernikahan'
      ? [
          { name: profileOne, roleLabel: 'Mempelai Perempuan', photoMediaId: profileOneMedia?.id, photoUrl: profileOneMedia?.url },
          { name: profileTwo, roleLabel: 'Mempelai Laki-laki', photoMediaId: profileTwoMedia?.id, photoUrl: profileTwoMedia?.url },
        ]
      : [{ name: profileOne, roleLabel: type === 'Khitanan' || type === 'Aqiqah' ? 'Ananda' : 'Profil utama', photoMediaId: profileOneMedia?.id, photoUrl: profileOneMedia?.url }];
    const input: CreateEventInput = { name, type, organizer, startsAt: new Date(startsAt).toISOString(), location, description, selfServiceEnabled, photoMediaId, photoUrl, profiles };
    try { await addEvent(input); onClose(); }
    catch (error) { notify('Acara belum dapat dibuat', error instanceof Error ? error.message : 'Coba kembali.', 'error'); }
    finally { setSaving(false); }
  };

  const editorProfile = getGuestFormProfile(type);
  return <Modal open={open} onClose={onClose} title="Buat buku tamu baru" description={`Langkah ${step} dari 2 · ${step === 1 ? 'Informasi acara / layanan' : 'Halaman publik & identitas'}`} size="lg">
    <div className="step-indicator"><span className="active"><i>{step > 1 ? <Check size={13} /> : '1'}</i>Informasi utama</span><b /><span className={step === 2 ? 'active' : ''}><i>2</i>Publikasi</span></div>
    {step === 1 ? <div className="form-grid form-grid--2">
      <Field label="Nama acara / layanan" required className="form-grid__full"><Input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder={editorProfile.eventNamePlaceholder} maxLength={140} /></Field>
      <Field label="Jenis acara / instansi" required><Select value={type} onChange={(event) => setType(event.target.value as EventType)}>{EVENT_TYPE_GROUPS.map((group) => <optgroup key={group.label} label={group.label}>{group.values.map((item) => <option key={item}>{item}</option>)}</optgroup>)}</Select></Field>
      <Field label="Tanggal & waktu mulai" required><Input type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} /></Field>
      <Field label="Penyelenggara / instansi" className="form-grid__full"><Input value={organizer} onChange={(event) => setOrganizer(event.target.value)} placeholder={editorProfile.organizerPlaceholder} /></Field>
      <Field label="Lokasi" className="form-grid__full"><Input value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Nama gedung, alamat, kantor, atau tautan lokasi" /></Field>
      <Field label="Deskripsi singkat" className="form-grid__full"><textarea className="input textarea" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Sambutan singkat untuk ditampilkan pada halaman tamu" /></Field>
    </div> : <div className="event-publish-form">
      <div className="photo-upload-row">
        <div className="photo-upload-preview">{photoUrl ? <img src={photoUrl} alt="Pratinjau foto acara" /> : <ImagePlus size={27} />}</div>
        <div><strong>Foto atau logo acara <span>(opsional)</span></strong><p>JPG, PNG, atau WebP · Maksimal 2 MB</p>{photoError && <p className="text-error">{photoError}</p>}<div className="button-row"><label className="button button--secondary button--sm"><ImagePlus size={15} />{photoUrl ? 'Ganti foto' : 'Pilih foto'}<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => void upload(event.target.files?.[0])} /></label>{photoUrl && <Button size="sm" variant="ghost" icon={<Trash2 size={15} />} onClick={() => { setPhotoUrl(''); setPhotoMediaId(undefined); }}>Hapus</Button>}</div></div>
      </div>
      {!isInstitutionType(type) && <div className="form-grid form-grid--2">
        <Field label={type === 'Pernikahan' ? 'Nama mempelai perempuan' : 'Nama profil utama'}><div className="profile-input-photo"><Input value={profileOne} onChange={(event) => setProfileOne(event.target.value)} placeholder="Nama yang ditampilkan" /><label title="Pilih foto profil">{profileOneMedia ? <img src={profileOneMedia.url} alt="Pratinjau profil pertama" /> : <ImagePlus size={17} />}<input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(event) => void uploadProfile(event.target.files?.[0], 'one')} /></label></div></Field>
        {type === 'Pernikahan' && <Field label="Nama mempelai laki-laki"><div className="profile-input-photo"><Input value={profileTwo} onChange={(event) => setProfileTwo(event.target.value)} placeholder="Nama yang ditampilkan" /><label title="Pilih foto profil">{profileTwoMedia ? <img src={profileTwoMedia.url} alt="Pratinjau profil kedua" /> : <ImagePlus size={17} />}<input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(event) => void uploadProfile(event.target.files?.[0], 'two')} /></label></div></Field>}
      </div>}
      <div className="publish-setting"><span className="publish-setting__icon"><QrCode size={21} /></span><div><strong>Aktifkan input mandiri tamu</strong><p>Tamu dapat mengisi melalui tautan atau QR tanpa akun.</p></div><Toggle checked={selfServiceEnabled} onChange={setSelfServiceEnabled} label="Aktifkan input mandiri" /></div>
      <div className="form-note"><UsersRound size={16} /><span>Daftar tamu tidak pernah ditampilkan pada halaman publik.</span></div>
    </div>}
    <footer className="modal__footer"><Button variant="ghost" onClick={step === 1 ? onClose : () => setStep(1)}>{step === 1 ? 'Batal' : 'Kembali'}</Button>{step === 1 ? <Button onClick={next}>Lanjutkan<ChevronRight size={17} /></Button> : <Button onClick={() => void submit()} loading={saving} icon={<CalendarDays size={17} />}>Buat buku tamu</Button>}</footer>
  </Modal>;
}

export function EventStatusBadge({ event }: { event: EventItem }) {
  return <Badge tone={event.status === 'active' ? 'green' : event.status === 'completed' ? 'blue' : 'neutral'} dot>{event.status === 'active' ? 'Aktif' : event.status === 'completed' ? 'Selesai' : event.status === 'archived' ? 'Diarsipkan' : 'Dinonaktifkan'}</Badge>;
}
