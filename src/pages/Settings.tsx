import { AlertTriangle, Bell, Check, CheckCircle2, ChevronRight, Cloud, CloudOff, Database, ExternalLink, FileText, HardDrive, ImagePlus, Info, Link2, Mail, RefreshCw, Save, ShieldCheck, Smartphone, Sparkles, Trash2, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { QrModal } from '../components/EventModals';
import { Badge, Button, Field, Input, Modal, Select, Toggle } from '../components/UI';
import { useApp } from '../context/AppContext';
import { db } from '../lib/db';
import { storeMediaFile } from '../lib/media';
import { supabase } from '../lib/supabase';
import { getNativePersistenceStatus, persistNativeSnapshotNow } from '../lib/native-sqlite';
import { getSyncFailureNotificationsEnabled, setSyncFailureNotificationsEnabled } from '../lib/preferences';

const tabs = [
  { id: 'profile', label: 'Profil saya', icon: UserRound },
  { id: 'event', label: 'Acara & publikasi', icon: Link2 },
  { id: 'offline', label: 'Offline & sinkronisasi', icon: Cloud },
  { id: 'plan', label: 'Paket & data', icon: Sparkles },
];

export default function Settings() {
  const { user, selectedEvent, updateEvent, changeEventPhoto, isDemo, isOnline, syncing, syncNow, notify, guests, events, getEventPermissions, entitlement, ownedEventCount, eventLimit } = useApp();
  const [tab, setTab] = useState('profile');
  const [fullName, setFullName] = useState(user?.name || '');
  const [qrOpen, setQrOpen] = useState(false);
  const [storage, setStorage] = useState<{ usage: number; quota: number }>({ usage: 0, quota: 0 });
  const [resetOpen, setResetOpen] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [eventSaving, setEventSaving] = useState(false);
  const [eventName, setEventName] = useState(selectedEvent?.name || '');
  const [eventLocation, setEventLocation] = useState(selectedEvent?.location || '');
  const [syncFailureNotifications, setSyncFailureNotifications] = useState(true);
  const canManageEvent = getEventPermissions(selectedEvent?.id).manageEvent;
  const visibleTabs = tabs.filter((item) => item.id !== 'event' || canManageEvent);
  useEffect(() => { if (tab === 'event' && !canManageEvent) setTab('profile'); }, [tab, canManageEvent]);
  useEffect(() => { setEventName(selectedEvent?.name || ''); setEventLocation(selectedEvent?.location || ''); }, [selectedEvent?.id, selectedEvent?.name, selectedEvent?.location]);
  useEffect(() => { if (user) setSyncFailureNotifications(getSyncFailureNotificationsEnabled(user.id)); }, [user]);
  useEffect(() => { void navigator.storage?.estimate().then((estimate) => setStorage({ usage: estimate.usage || 0, quota: estimate.quota || 0 })); }, [guests, events]);
  const saveProfile = async () => {
    if (!fullName.trim()) return;
    setSaving(true);
    try {
      if (!isDemo && supabase) {
        const { error } = await supabase.from('profiles').update({ full_name: fullName.trim() }).eq('id', user?.id);
        if (error) throw error;
      }
      notify('Profil disimpan', isDemo ? 'Perubahan nama hanya berlaku pada sesi pratinjau ini.' : 'Profil Anda telah diperbarui.');
    } catch (error) { notify('Profil belum tersimpan', error instanceof Error ? error.message : 'Coba kembali.', 'error'); }
    finally { setSaving(false); }
  };
  const saveEventInfo = async () => {
    if (!selectedEvent || eventName.trim().length < 2) return;
    setEventSaving(true);
    try { await updateEvent(selectedEvent.id, { name: eventName.trim(), location: eventLocation.trim() }); }
    catch (error) { notify('Informasi acara belum tersimpan', error instanceof Error ? error.message : 'Coba kembali.', 'error'); }
    finally { setEventSaving(false); }
  };
  const changeEventSettings = async (changes: Parameters<typeof updateEvent>[1]) => {
    if (!selectedEvent) return;
    try { await updateEvent(selectedEvent.id, changes); }
    catch (error) { notify('Pengaturan acara belum tersimpan', error instanceof Error ? error.message : 'Coba kembali.', 'error'); }
  };
  const changePhoto = async (file?: File) => {
    if (!file || !selectedEvent || !user) return;
    setEventSaving(true);
    try { const media = await storeMediaFile(file, user.id, selectedEvent.id); await changeEventPhoto(selectedEvent.id, media.id); }
    catch (error) { notify('Foto belum dapat diperbarui', error instanceof Error ? error.message : 'Coba kembali.', 'error'); }
    finally { setEventSaving(false); }
  };
  const resetDemo = async () => {
    await Promise.all([db.events.clear(), db.guests.clear(), db.staff.clear(), db.outbox.clear(), db.auditLogs.clear(), db.media.clear(), db.meta.clear()]);
    const mirrored = await persistNativeSnapshotNow();
    if (!mirrored) {
      notify('Reset belum selesai', 'Snapshot SQLite lama belum dapat dibersihkan. Jangan tutup aplikasi; coba lagi setelah penyimpanan native tersedia.', 'error');
      return;
    }
    location.reload();
  };
  const deactivateAccount = async () => {
    if (!supabase || !user) return;
    setDeactivating(true);
    try {
      const pending = await db.outbox.where('ownerId').equals(user.id).and((item) => item.status !== 'SYNCED').count();
      if (pending) throw new Error(`${pending} perubahan belum tersinkron. Sambungkan perangkat dan selesaikan sinkronisasi sebelum menonaktifkan akun.`);
      const { data, error } = await supabase.rpc('request_account_deletion');
      if (error) throw error;
      notify('Akun dinonaktifkan', `Penghapusan permanen dijadwalkan pada ${new Date(data).toLocaleString('id-ID')}.`);
      setDeactivateOpen(false);
      window.setTimeout(() => location.reload(), 500);
    } catch (error) { notify('Akun tidak dinonaktifkan', error instanceof Error ? error.message : 'Coba kembali.', 'error'); }
    finally { setDeactivating(false); }
  };
  const changeSyncFailureNotifications = (enabled: boolean) => {
    if (!user) return;
    if (!setSyncFailureNotificationsEnabled(user.id, enabled)) {
      notify('Preferensi belum tersimpan', 'Penyimpanan browser tidak tersedia. Coba kembali.', 'error');
      return;
    }
    setSyncFailureNotifications(enabled);
    notify('Preferensi notifikasi disimpan', enabled ? 'Peringatan otomatis untuk kegagalan sinkronisasi diaktifkan.' : 'Peringatan otomatis dinonaktifkan. Status antrean tetap tersedia pada pengaturan dan hasil sinkronisasi manual.', 'info');
  };
  const nativeStatus = getNativePersistenceStatus();
  const paidPlan = entitlement.planName !== 'Free';
  const subscriptionStatus = ({ active: 'Aktif', trialing: 'Uji coba', past_due: 'Pembayaran tertunda', cancelled: 'Dibatalkan' } as Record<string, string>)[entitlement.status] || entitlement.status;

  return <div className="settings-page">
    <section className="page-heading"><div><h2>Pengaturan</h2><p>Kelola akun, acara, penyimpanan lokal, dan preferensi Anda.</p></div></section>
    {user?.accountStatus === 'suspended' && <div className="admin-not-tested"><AlertTriangle size={20} /><div><strong>Akun sedang nonaktif</strong><p>Akses dan sinkronisasi diblokir.{user.purgeAfter ? ` Penghapusan permanen dijadwalkan ${new Date(user.purgeAfter).toLocaleString('id-ID')}.` : ''} Hubungi admin platform untuk pemulihan sebelum purge diklaim.</p></div></div>}
    <div className="settings-layout"><nav className="settings-tabs" aria-label="Bagian pengaturan">{visibleTabs.map(({ id, label, icon: Icon }) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}><Icon size={18} />{label}<ChevronRight size={15} /></button>)}<div className="settings-help"><ShieldCheck size={22} /><strong>Privasi Anda penting</strong><p>Pelajari bagaimana data Anda disimpan dan dilindungi.</p><Link to="/legal/privacy">Baca kebijakan privasi<ExternalLink size={13} /></Link></div></nav>
      <div className="settings-content">
        {tab === 'profile' && <><section className="panel settings-section"><header><div><h3>Informasi profil</h3><p>Informasi ini digunakan pada akun dan aktivitas pencatatan Anda.</p></div></header><div className="profile-photo-setting"><span className="settings-avatar">{user?.initials}</span><div><strong>Foto profil</strong><p>Foto profil akun akan tersedia pada pengembangan berikutnya.</p><Button size="sm" variant="secondary" disabled>Unggah foto</Button></div></div><div className="form-grid form-grid--2"><Field label="Nama lengkap"><Input value={fullName} onChange={(event) => setFullName(event.target.value)} /></Field><Field label="Alamat email" hint="Email dikelola melalui Supabase Auth"><Input value={user?.email || ''} disabled /></Field></div><footer><Button icon={<Save size={16} />} loading={saving} onClick={() => void saveProfile()}>Simpan perubahan</Button></footer></section><section className="panel settings-section"><header><div><h3>Preferensi notifikasi</h3><p>Pilih informasi yang ingin Anda terima.</p></div></header><PreferenceRow icon={<Mail size={18} />} title="Ringkasan acara melalui email" description="Dapatkan rekap setelah acara selesai (memerlukan layanan email)." disabled /><PreferenceRow icon={<Bell size={18} />} title="Peringatan sinkronisasi otomatis" description="Tampilkan toast saat pengiriman latar belakang gagal. Hasil sinkronisasi manual tetap ditampilkan." checked={syncFailureNotifications} onChange={changeSyncFailureNotifications} /></section>{!isDemo && user?.role !== 'platform_admin' && <section className="panel settings-section"><header><div><h3>Nonaktifkan akun</h3><p>Akses diblokir sekarang; data Supabase dan object R2 dihapus permanen setelah 30 hari.</p></div></header><div className="admin-not-tested"><AlertTriangle size={18} /><div><strong>Perubahan belum terkirim harus disinkronkan dahulu</strong><p>Pemulihan hanya dapat dilakukan sebelum Worker mengklaim job purge. Setelah purge dimulai, pembatalan tidak tersedia.</p></div></div><footer><Button variant="danger" disabled={user?.accountStatus === 'suspended'} onClick={() => setDeactivateOpen(true)}>Nonaktifkan & jadwalkan penghapusan</Button></footer></section>}</>}
        {tab === 'event' && selectedEvent && <><section className="panel settings-section"><header><div><h3>Informasi acara terpilih</h3><p>Perubahan berlaku untuk {selectedEvent.name}.</p></div><Badge tone="green" dot>{selectedEvent.status === 'active' ? 'Aktif' : selectedEvent.status}</Badge></header><div className="photo-upload-row settings-event-photo"><div className="photo-upload-preview">{selectedEvent.photoUrl ? <img src={selectedEvent.photoUrl} alt="Foto acara" /> : <ImagePlus size={27} />}</div><div><strong>Foto atau logo acara</strong><p>JPG, PNG, atau WebP · Maksimal 2 MB · Bucket privat</p><div className="button-row"><label className="button button--secondary button--sm"><ImagePlus size={15} />{selectedEvent.photoUrl ? 'Ganti foto' : 'Pilih foto'}<input type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(event) => void changePhoto(event.target.files?.[0])} /></label>{selectedEvent.photoUrl && <Button size="sm" variant="ghost" loading={eventSaving} icon={<Trash2 size={15} />} onClick={() => void changeEventPhoto(selectedEvent.id).catch((error) => notify('Foto belum dapat dihapus', error instanceof Error ? error.message : 'Coba kembali.', 'error'))}>Hapus</Button>}</div></div></div><div className="form-grid form-grid--2"><Field label="Nama acara" className="form-grid__full"><Input value={eventName} onChange={(event) => setEventName(event.target.value)} maxLength={140} /></Field><Field label="Status acara"><Select value={selectedEvent.status} onChange={(event) => void changeEventSettings({ status: event.target.value as typeof selectedEvent.status })}><option value="active">Aktif</option><option value="completed">Selesai</option><option value="disabled">Dinonaktifkan</option><option value="archived">Diarsipkan</option></Select></Field><Field label="Tautan publik"><div className="copy-field"><Input readOnly value={`/e/${selectedEvent.publicSlug}`} /><Button size="sm" variant="secondary" onClick={() => setQrOpen(true)}>QR</Button></div></Field><Field label="Lokasi" className="form-grid__full"><Input value={eventLocation} onChange={(event) => setEventLocation(event.target.value)} maxLength={500} /></Field></div><div className="settings-event-save"><Button size="sm" loading={eventSaving} icon={<Save size={15} />} onClick={() => void saveEventInfo()}>Simpan informasi acara</Button></div><div className="publish-setting"><span className="publish-setting__icon"><Smartphone size={20} /></span><div><strong>Izinkan input mandiri tamu</strong><p>Jika dinonaktifkan, endpoint publik akan menolak pengiriman baru.</p></div><Toggle checked={selectedEvent.selfServiceEnabled} onChange={(value) => void changeEventSettings({ selfServiceEnabled: value })} label="Input mandiri tamu" /></div></section><section className="panel settings-section"><header><div><h3>Profil yang tampil di halaman tamu</h3><p>Susunan profil mengikuti kebutuhan acara, tidak dikunci oleh jenis acara.</p></div></header>{selectedEvent.profiles.length ? <div className="event-profile-list">{selectedEvent.profiles.map((profile) => <div key={profile.id}><span className="settings-avatar settings-avatar--small">{profile.photoUrl ? <img src={profile.photoUrl} alt="" /> : profile.name.split(' ').map((word) => word[0]).slice(0, 2).join('')}</span><div><strong>{profile.name}</strong><p>{profile.roleLabel}</p></div><Badge tone="green"><Check size={12} />Ditampilkan</Badge></div>)}</div> : <div className="inline-empty">Belum ada profil. Profil dapat ditambahkan saat membuat acara.</div>}</section></>}
        {tab === 'offline' && <><section className="panel settings-section"><header><div><h3>Status penyimpanan & sinkronisasi</h3><p>Data lokal tetap tersedia saat koneksi terputus.</p></div><Badge tone={isOnline ? 'green' : 'gold'} dot>{isOnline ? 'Perangkat online' : 'Perangkat offline'}</Badge></header><div className={`connection-card ${isOnline ? '' : 'connection-card--offline'}`}>{isOnline ? <Cloud size={27} /> : <CloudOff size={27} />}<div><strong>{isDemo ? 'Mode pratinjau lokal' : isOnline ? 'Terhubung ke Supabase' : 'Bekerja dalam mode offline'}</strong><p>{isDemo ? 'Tidak ada data yang dikirim ke server. Sinkronisasi server berstatus NOT TESTED.' : isOnline ? 'Antrean akan dikirim menggunakan idempotency key.' : 'Perubahan baru disimpan di perangkat hingga koneksi kembali.'}</p></div><Button variant="secondary" size="sm" loading={syncing} icon={<RefreshCw size={15} />} onClick={() => void syncNow()}>{isDemo ? 'Perbarui lokal' : 'Sinkronkan'}</Button></div><div className="storage-details"><div><HardDrive size={19} /><span>Penyimpanan browser digunakan<strong>{storage.usage ? `${(storage.usage / 1024 / 1024).toFixed(2)} MB` : 'Menghitung...'}</strong></span></div><div><Database size={19} /><span>Catatan lokal<strong>{guests.length} tamu · {events.length} acara</strong></span></div><div><CheckCircle2 size={19} /><span>Menunggu sinkronisasi<strong>{guests.filter((guest) => guest.syncStatus !== 'SYNCED').length} perubahan</strong></span></div></div></section><section className="panel settings-section"><header><div><h3>Cara kerja offline</h3><p>Batasan penting untuk menjaga data tetap jujur dan dapat dilacak.</p></div></header><ul className="offline-rules"><li><Check size={15} />App shell dan data yang pernah dimuat tetap dapat dibuka.</li><li><Check size={15} />Input baru memperoleh UUID dan masuk outbox sebelum dikirim.</li><li><Check size={15} />Retry memakai backoff dan tidak menghapus data lokal sebelum konfirmasi.</li><li><AlertTriangle size={15} />Perangkat yang belum pernah membuka aplikasi tidak dijanjikan dapat bekerja offline.</li><li><AlertTriangle size={15} />Penyuntingan/penghapusan online tidak ditimpa diam-diam saat offline.</li></ul></section><section className="panel settings-section"><header><div><h3>Penyimpanan native Android</h3><p>SQLite native menyimpan salinan pemulihan cache dan outbox WebView.</p></div><Badge tone={nativeStatus.available ? 'green' : nativeStatus.supported ? 'red' : 'neutral'}>{nativeStatus.available ? 'SQLite aktif' : nativeStatus.supported ? 'Perlu diperiksa' : 'Bukan Android native'}</Badge></header><div className="admin-not-tested"><Database size={18} /><div><strong>{nativeStatus.supported ? 'Database bukutamu-offline' : 'Web/PWA memakai IndexedDB'}</strong><p>{nativeStatus.error || (nativeStatus.supported ? 'Plugin native terpasang pada source. Uji process death dan pemulihan pada perangkat fisik tetap diperlukan.' : 'IndexedDB pada Web/PWA tidak dilabeli sebagai SQLite native.')}</p></div></div></section></>}
        {tab === 'plan' && <><section className="current-plan-card"><div><Badge tone="gold"><Sparkles size={12} />PAKET SAAT INI{entitlement.source === 'cache' ? ' · CACHE' : entitlement.source === 'demo' ? ' · DEMO' : ''}</Badge><h3>BukuTamu {entitlement.planName}</h3><p>{isDemo ? 'Mode pratinjau lokal; paket dan kuota production tidak diubah.' : paidPlan ? 'Entitlement berbayar yang telah divalidasi oleh server.' : 'Pencatatan tamu dengan batas acara yang ditegakkan oleh backend.'}</p></div><div className="plan-price"><strong>{paidPlan ? subscriptionStatus : 'Rp0'}</strong><span>{paidPlan ? entitlement.planName : '/ bulan'}</span></div><ul><li><Check size={15} />{eventLimit === null ? isDemo ? `${ownedEventCount} acara demo · kuota production tidak diterapkan` : `${ownedEventCount} acara · kuota tidak dibatasi` : `${ownedEventCount}/${eventLimit} acara digunakan`}</li><li><Check size={15} />Form publik melalui tautan & QR</li><li><Check size={15} />{entitlement.premium ? 'Tema Premium aktif' : 'Tema Free dengan fallback aman'}</li></ul><p className="plan-note"><Info size={14} />{isDemo ? 'Mode demo tidak memvalidasi paket atau kuota production. ' : ''}{entitlement.source === 'cache' ? 'Informasi berasal dari cache; sambungkan ke internet untuk validasi terbaru. ' : ''}{paidPlan && entitlement.currentPeriodEndsAt ? `Berlaku hingga ${new Date(entitlement.currentPeriodEndsAt).toLocaleDateString('id-ID')}. ` : ''}Perubahan paket mengikuti bukti server; checkout upgrade otomatis belum tersedia.</p></section><section className="panel settings-section"><header><div><h3>Privasi & kontrol data</h3><p>Anda tetap memiliki kendali atas data akun dan acara.</p></div></header><Link to="/legal/privacy" className="settings-link-row"><FileText size={19} /><div><strong>Kebijakan privasi</strong><p>Informasi pengumpulan dan penggunaan data</p></div><ExternalLink size={16} /></Link><Link to="/legal/terms" className="settings-link-row"><FileText size={19} /><div><strong>Syarat penggunaan</strong><p>Ketentuan penggunaan platform BukuTamu</p></div><ExternalLink size={16} /></Link><Link to="/legal/data-deletion" className="settings-link-row"><Trash2 size={19} /><div><strong>Penghapusan akun & data</strong><p>Panduan permintaan dan prosedur pemulihan</p></div><ChevronRight size={16} /></Link></section>{isDemo && <section className="panel settings-section danger-zone"><header><div><h3>Atur ulang data pratinjau</h3><p>Menghapus perubahan lokal dan memuat kembali data contoh awal.</p></div></header><Button variant="danger" size="sm" icon={<Trash2 size={15} />} onClick={() => setResetOpen(true)}>Atur ulang data demo</Button></section>}</>}
      </div>
    </div>
    <QrModal event={selectedEvent} open={qrOpen} onClose={() => setQrOpen(false)} />
    <Modal open={deactivateOpen} onClose={() => { if (!deactivating) setDeactivateOpen(false); }} title="Nonaktifkan akun dan jadwalkan penghapusan?" description="Akses tenant diblokir sekarang. Purge permanen berjalan setelah 30 hari." size="sm"><div className="admin-not-tested"><AlertTriangle size={19} /><div><strong>Supabase dan R2 termasuk dalam purge</strong><p>Semua acara, tamu, membership, Auth user, dan object cloud/bukutamu akun akan dihapus. Setelah Worker mulai memproses, penghapusan tidak dapat dibatalkan.</p></div></div><div className="modal__footer"><Button variant="ghost" onClick={() => setDeactivateOpen(false)}>Batal</Button><Button variant="danger" loading={deactivating} onClick={() => void deactivateAccount()}>Ya, nonaktifkan akun</Button></div></Modal>
    <Modal open={resetOpen} onClose={() => setResetOpen(false)} title="Atur ulang semua data demo?" description="Seluruh perubahan lokal pada browser ini akan dihapus." size="sm"><p className="modal-explanation">Tindakan ini hanya memengaruhi mode pratinjau dan tidak mengubah resource cloud.</p><div className="modal__footer"><Button variant="ghost" onClick={() => setResetOpen(false)}>Batal</Button><Button variant="danger" onClick={() => void resetDemo()}>Hapus & atur ulang</Button></div></Modal>
  </div>;
}

function PreferenceRow({ icon, title, description, checked = false, onChange = () => undefined, disabled = false }: { icon: React.ReactNode; title: string; description: string; checked?: boolean; onChange?: (value: boolean) => void; disabled?: boolean }) {
  return <div className="preference-row"><span>{icon}</span><div><strong>{title}</strong><p>{description}</p></div><Toggle checked={checked} onChange={onChange} label={title} disabled={disabled} />{disabled && <Badge>Segera</Badge>}</div>;
}
