import { AlertTriangle, Check, CheckCircle2, Cloud, CloudOff, Database, Download, HardDrive, RefreshCw, ShieldCheck, Trash2 } from '../icons';
import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { readBrowserStorageStatus, requestBrowserStoragePersistence, type BrowserStorageStatus } from '../lib/browser-storage';
import { getNativePersistenceStatus } from '../lib/native-sqlite';
import { createOutboxRecoveryFile, discardQuarantinedOutbox, listQuarantinedOutbox } from '../lib/offline-recovery';
import type { OutboxItem } from '../types';
import { LocalBackupSettings } from './LocalBackupSettings';
import { Badge, Button, Field, Input, Modal } from './UI';

const initialStorage: BrowserStorageStatus = {
  supported: false,
  usage: null,
  quota: null,
  persistence: 'unknown',
  canRequestPersistence: false,
};

export function OfflineSettings() {
  const { user, isDemo, isOnline, syncing, syncNow, notify, guests, events } = useApp();
  const [storage, setStorage] = useState(initialStorage);
  const [persistenceBusy, setPersistenceBusy] = useState(false);
  const [quarantined, setQuarantined] = useState<OutboxItem[]>([]);
  const [recoveryError, setRecoveryError] = useState('');
  const [exportedKey, setExportedKey] = useState('');
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [discarding, setDiscarding] = useState(false);
  const nativeStatus = getNativePersistenceStatus();
  const recoveryKey = quarantined.map((item) => item.id).sort().join(',');

  const refreshStorage = useCallback(async () => {
    setStorage(await readBrowserStorageStatus());
  }, []);

  const refreshRecovery = useCallback(async () => {
    if (!user) { setQuarantined([]); return; }
    try {
      setQuarantined(await listQuarantinedOutbox(user.id, events.map((event) => event.id)));
      setRecoveryError('');
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : 'Antrean pemulihan belum dapat dibaca.');
    }
  }, [events, user]);

  useEffect(() => { void refreshStorage(); }, [guests, events, refreshStorage]);
  useEffect(() => { void refreshRecovery(); }, [refreshRecovery]);
  useEffect(() => { setRecoveryOpen(false); setConfirmation(''); }, [recoveryKey]);

  const requestPersistence = async () => {
    setPersistenceBusy(true);
    const result = await requestBrowserStoragePersistence();
    await refreshStorage();
    setPersistenceBusy(false);
    if (result === 'granted') notify('Penyimpanan persisten aktif', 'Risiko penghapusan otomatis berkurang. Tetap simpan backup/ekspor penting.', 'success');
    else if (result === 'denied') notify('Browser tidak memberikan penyimpanan persisten', 'Data dan antrean tetap tersedia dalam mode best-effort. Jangan membersihkan data situs sebelum ekspor.', 'info');
    else notify('Persistensi belum dapat diaktifkan', 'Browser menolak atau tidak mendukung permintaan ini. Tidak ada data yang dihapus.', 'error');
  };

  const exportRecovery = () => {
    try {
      const file = createOutboxRecoveryFile(quarantined);
      const url = URL.createObjectURL(new Blob([file.contents], { type: 'application/json' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.filename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportedKey(recoveryKey);
      notify('File pemulihan disiapkan', `${file.filename} dikirim ke unduhan browser. Periksa isi file sebelum menghapus antrean lokal.`, 'info');
    } catch (error) {
      notify('Ekspor pemulihan gagal', error instanceof Error ? error.message : 'Antrean tidak diubah. Coba kembali.', 'error');
    }
  };

  const discardRecovery = async () => {
    if (!user || confirmation !== 'HAPUS' || exportedKey !== recoveryKey) return;
    setDiscarding(true);
    try {
      const removed = await discardQuarantinedOutbox(user.id, quarantined.map((item) => item.id), events.map((event) => event.id));
      setRecoveryOpen(false);
      setConfirmation('');
      await refreshRecovery();
      notify('Antrean lokal telah dihapus', `${removed} antrean dihapus setelah konfirmasi. Data server tidak diubah; gunakan file JSON untuk pemulihan manual.`, 'info');
    } catch (error) {
      notify('Antrean tidak dihapus', error instanceof Error ? error.message : 'Coba muat ulang daftar pemulihan.', 'error');
      await refreshRecovery();
    } finally { setDiscarding(false); }
  };

  const persistenceLabel = storage.persistence === 'persistent' ? 'Persisten'
    : storage.persistence === 'best-effort' ? 'Best-effort'
      : storage.persistence === 'unsupported' ? 'Tidak didukung' : 'Belum diketahui';

  return <>
    <LocalBackupSettings />

    <section className="panel settings-section">
      <header><div><h3>Status penyimpanan & sinkronisasi</h3><p>Data lokal tetap tersedia saat koneksi terputus.</p></div><Badge tone={isOnline ? 'green' : 'gold'} dot>{isOnline ? 'Perangkat online' : 'Perangkat offline'}</Badge></header>
      <div className={`connection-card ${isOnline ? '' : 'connection-card--offline'}`}>{isOnline ? <Cloud size={27} /> : <CloudOff size={27} />}<div><strong>{isDemo ? 'Mode pratinjau lokal' : isOnline ? 'Terhubung ke Supabase' : 'Bekerja dalam mode offline'}</strong><p>{isDemo ? 'Tidak ada data yang dikirim ke server. Sinkronisasi server berstatus NOT TESTED.' : isOnline ? 'Antrean akan dikirim menggunakan idempotency key.' : 'Perubahan baru disimpan di perangkat hingga koneksi kembali.'}</p></div><Button variant="secondary" size="sm" loading={syncing} icon={<RefreshCw size={15} />} onClick={() => void syncNow()}>{isDemo ? 'Perbarui lokal' : 'Sinkronkan'}</Button></div>
      <div className="storage-details"><div><HardDrive size={19} /><span>Penyimpanan browser digunakan<strong>{storage.usage === null ? 'Tidak tersedia' : `${(storage.usage / 1024 / 1024).toFixed(2)} MB`}</strong></span></div><div><Database size={19} /><span>Catatan lokal<strong>{guests.length} tamu · {events.length} acara</strong></span></div><div><CheckCircle2 size={19} /><span>Menunggu sinkronisasi<strong>{guests.filter((guest) => guest.syncStatus !== 'SYNCED').length} perubahan</strong></span></div></div>
    </section>

    <section className="panel settings-section storage-persistence">
      <header><div><h3>Perlindungan penyimpanan browser</h3><p>Periksa apakah browser memberi persistensi atau masih dapat membersihkan data saat storage penuh.</p></div><Badge tone={storage.persistence === 'persistent' ? 'green' : storage.persistence === 'best-effort' ? 'gold' : 'neutral'}>{persistenceLabel}</Badge></header>
      <div className="storage-persistence__body"><ShieldCheck size={21} /><div><strong>{storage.persistence === 'persistent' ? 'Browser telah memberikan penyimpanan persisten' : 'Persistensi bukan pengganti backup'}</strong><p>{storage.persistence === 'best-effort' ? 'Anda dapat meminta persistensi. Keputusan tetap berada pada browser dan tidak ada data yang dijamin abadi.' : 'Pengguna tetap dapat membersihkan data situs. Ekspor catatan penting dan selesaikan sinkronisasi secara berkala.'}</p></div>{storage.canRequestPersistence && <Button size="sm" variant="secondary" loading={persistenceBusy} onClick={() => void requestPersistence()}>Minta penyimpanan persisten</Button>}</div>
    </section>

    {(quarantined.length > 0 || recoveryError) && <section className="panel settings-section offline-recovery">
      <header><div><h3>Pemulihan antrean tanpa akses acara</h3><p>Acara telah dihapus atau akses Anda dicabut. Antrean ini tidak dapat disinkronkan ke acara tersebut.</p></div><Badge tone="gold">{quarantined.length} antrean</Badge></header>
      {recoveryError ? <div className="admin-not-tested"><AlertTriangle size={18} /><div><strong>Daftar pemulihan belum tersedia</strong><p>{recoveryError}</p></div></div> : <>
        <div className="admin-not-tested"><AlertTriangle size={18} /><div><strong>Ekspor sebelum mengambil tindakan</strong><p>JSON berisi data tamu dan hanya dibuat atas aksi Anda. Tidak ada file yang diunggah. Penghapusan antrean bersifat permanen dan tidak menghapus data server.</p></div></div>
        <ul className="recovery-queue-list">{quarantined.map((item) => <li key={item.id}><div><strong>{item.payload.guestName}</strong><span>{item.status} · {new Date(item.createdAt).toLocaleString('id-ID')}</span></div><code>{item.eventId}</code></li>)}</ul>
        <footer className="recovery-actions"><Button variant="secondary" icon={<Download size={16} />} onClick={exportRecovery}>Ekspor JSON</Button><Button variant="danger" icon={<Trash2 size={16} />} disabled={exportedKey !== recoveryKey} title={exportedKey !== recoveryKey ? 'Ekspor daftar terbaru terlebih dahulu' : undefined} onClick={() => setRecoveryOpen(true)}>Hapus antrean setelah ekspor</Button></footer>
      </>}
    </section>}

    <section className="panel settings-section"><header><div><h3>Cara kerja offline</h3><p>Batasan penting untuk menjaga data tetap jujur dan dapat dilacak.</p></div></header><ul className="offline-rules"><li><Check size={15} />App shell dan data yang pernah dimuat tetap dapat dibuka.</li><li><Check size={15} />Input baru memperoleh UUID dan masuk outbox sebelum dikirim.</li><li><Check size={15} />Retry memakai backoff dan tidak menghapus data lokal sebelum konfirmasi.</li><li><Check size={15} />Outbox yang sudah SYNCED dibersihkan setelah retensi tujuh hari; catatan tamu tetap ada.</li><li><AlertTriangle size={15} />Perangkat yang belum pernah membuka aplikasi tidak dijanjikan dapat bekerja offline.</li><li><AlertTriangle size={15} />Penyuntingan/penghapusan online tidak ditimpa diam-diam saat offline.</li></ul></section>
    <section className="panel settings-section"><header><div><h3>Penyimpanan native Android</h3><p>SQLite native menyimpan salinan pemulihan cache dan outbox WebView.</p></div><Badge tone={nativeStatus.available ? 'green' : nativeStatus.supported ? 'red' : 'neutral'}>{nativeStatus.available ? 'SQLite aktif' : nativeStatus.supported ? 'Perlu diperiksa' : 'Bukan Android native'}</Badge></header><div className="admin-not-tested"><Database size={18} /><div><strong>{nativeStatus.supported ? 'Database bukutamu-offline' : 'Web/PWA memakai IndexedDB'}</strong><p>{nativeStatus.error || (nativeStatus.supported ? 'Plugin native terpasang pada source. Uji process death dan pemulihan pada perangkat fisik tetap diperlukan.' : 'IndexedDB pada Web/PWA tidak dilabeli sebagai SQLite native.')}</p></div></div></section>

    <Modal open={recoveryOpen} onClose={() => { if (!discarding) setRecoveryOpen(false); }} title="Hapus antrean lokal setelah ekspor?" description={`${quarantined.length} antrean akan dihapus permanen dari perangkat ini.`} size="sm">
      <div className="admin-not-tested"><AlertTriangle size={19} /><div><strong>Pastikan file JSON sudah tersimpan dan dapat dibuka</strong><p>Tindakan ini tidak mengirim atau memulihkan data ke server. Setelah antrean dihapus, satu-satunya salinan pemulihan adalah file yang Anda ekspor.</p></div></div>
      <Field label="Ketik HAPUS untuk melanjutkan" required><Input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder="HAPUS" autoComplete="off" autoCapitalize="characters" /></Field>
      <div className="modal__footer"><Button variant="ghost" disabled={discarding} onClick={() => setRecoveryOpen(false)}>Batal</Button><Button variant="danger" loading={discarding} disabled={confirmation !== 'HAPUS'} onClick={() => void discardRecovery()}>Hapus antrean lokal</Button></div>
    </Modal>
  </>;
}
