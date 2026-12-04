import { useState } from 'react';
import { AlertTriangle, ArrowDownToLine, ArrowUpToLine, LockKeyhole, ShieldCheck } from '../icons';
import { useApp } from '../context/AppContext';
import { LOCAL_BACKUP_MIN_PASSPHRASE_LENGTH, createEncryptedLocalBackup, restoreLocalBackup } from '../lib/local-backup';
import { openBackupFile, saveBackupFile } from '../lib/local-backup-picker';
import { persistNativeSnapshotNow } from '../lib/native-sqlite';
import { Badge, Button, Field, Input, Modal } from './UI';

type BackupCounts = Record<'events' | 'guests' | 'staff' | 'outbox' | 'auditLogs' | 'media', number>;
type Operation = 'backup' | 'open' | 'restore' | null;

function summarizeCounts(counts: BackupCounts): string {
  return `${counts.events} acara, ${counts.guests} tamu, ${counts.staff} petugas, ${counts.outbox} antrean, ${counts.auditLogs} catatan aktivitas, ${counts.media} media`;
}

export function LocalBackupSettings() {
  const { user, isDemo, isOnline, syncing, syncNow, refreshLocalData, notify } = useApp();
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [operation, setOperation] = useState<Operation>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [backupContents, setBackupContents] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');

  const clearRestore = () => {
    setRestoreOpen(false);
    setBackupContents('');
    setRestorePassphrase('');
  };

  const createBackup = async () => {
    if (!user || passphrase.length < LOCAL_BACKUP_MIN_PASSPHRASE_LENGTH || passphrase !== confirmPassphrase) return;
    setOperation('backup');
    try {
      const file = await createEncryptedLocalBackup(user.id, passphrase);
      const saved = await saveBackupFile(file.filename, file.contents);
      if (saved === 'cancelled') {
        notify('Penyimpanan backup dibatalkan', 'Tidak ada file yang ditulis.', 'info');
      } else {
        notify('Backup terenkripsi tersimpan', `${file.filename} · ${summarizeCounts(file.recordCounts)}. File ini hanya disimpan di lokasi yang Anda pilih.`, 'success');
      }
      setPassphrase('');
      setConfirmPassphrase('');
    } catch (error) {
      notify('Backup belum tersimpan', error instanceof Error ? error.message : 'Data lokal tidak diubah. Coba kembali.', 'error');
    } finally { setOperation(null); }
  };

  const chooseBackup = async () => {
    setOperation('open');
    try {
      const contents = await openBackupFile();
      if (contents === null) {
        notify('Pemulihan dibatalkan', 'Tidak ada file yang dipilih dan data lokal tidak diubah.', 'info');
        return;
      }
      setBackupContents(contents);
      setRestorePassphrase('');
      setRestoreOpen(true);
    } catch (error) {
      notify('File backup tidak dapat dibuka', error instanceof Error ? error.message : 'Pilih file backup lain lalu coba kembali.', 'error');
    } finally { setOperation(null); }
  };

  const restoreBackup = async () => {
    if (!user || !backupContents || restorePassphrase.length < LOCAL_BACKUP_MIN_PASSPHRASE_LENGTH) return;
    setOperation('restore');
    let result: Awaited<ReturnType<typeof restoreLocalBackup>>;
    try {
      result = await restoreLocalBackup(backupContents, user.id, restorePassphrase);
    } catch (error) {
      setRestorePassphrase('');
      setOperation(null);
      notify('Data tidak dipulihkan', error instanceof Error ? error.message : 'File backup tidak berubah. Periksa frasa sandi dan akun.', 'error');
      return;
    }

    clearRestore();
    let viewUpdated = true;
    try { await refreshLocalData(); } catch { viewUpdated = false; }
    let nativeSaved = true;
    try { nativeSaved = await persistNativeSnapshotNow(); } catch { nativeSaved = false; }
    setOperation(null);
    const restoredTotal = Object.values(result.added).reduce((sum, count) => sum + count, 0);
    const keptTotal = Object.values(result.skippedExisting).reduce((sum, count) => sum + count, 0);
    const summary = `Ditambahkan: ${summarizeCounts(result.added)}. ${keptTotal} baris yang ID-nya sudah ada dipertahankan tanpa ditimpa.`;
    const followUp = [
      viewUpdated ? '' : 'Tutup lalu buka Pengaturan untuk memuat ulang tampilan lokal.',
      nativeSaved ? '' : 'Salinan pemulihan SQLite Android belum dapat diperbarui; biarkan aplikasi terbuka dan coba lagi setelahnya.',
      result.syncableOutbox > 0 && isOnline && !isDemo ? `${result.syncableOutbox} antrean untuk acara yang tersedia akan dicoba melalui sinkronisasi aplikasi.` : '',
      result.quarantinedOutbox > 0 ? `${result.quarantinedOutbox} antrean untuk acara yang belum tersedia tetap tersimpan di bagian pemulihan; server tetap menentukan aksesnya.` : '',
    ].filter(Boolean).join(' ');
    notify(restoredTotal ? 'Data lokal dipulihkan' : 'Tidak ada baris baru', `${summary}${followUp ? ` ${followUp}` : ''}`, viewUpdated && nativeSaved ? 'success' : 'error');

    if (result.syncableOutbox > 0 && isOnline && !isDemo && !syncing) void syncNow();
  };

  return <>
    <section className="panel settings-section local-backup-settings">
      <header><div><h3>Backup & pemulihan data</h3><p>Buat file terenkripsi dan simpan sendiri, atau pulihkan file yang sudah Anda pilih.</p></div><Badge tone="blue"><LockKeyhole size={13} />Manual</Badge></header>
      <div className="admin-not-tested"><ShieldCheck size={18} /><div><strong>File tidak pernah diunggah otomatis</strong><p>Di Android, pilih lokasi melalui pemilih dokumen sistem—termasuk Google Drive jika tersedia. Simpan frasa sandi secara terpisah; file tidak dapat dipulihkan tanpa frasa tersebut.</p></div></div>
      <div className="form-grid form-grid--2 local-backup-fields">
        <Field label="Frasa sandi backup" hint={`Minimal ${LOCAL_BACKUP_MIN_PASSPHRASE_LENGTH} karakter. Gunakan frasa unik yang mudah Anda simpan dengan aman.`} required>
          <Input type="password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} minLength={LOCAL_BACKUP_MIN_PASSPHRASE_LENGTH} maxLength={128} autoComplete="new-password" autoCapitalize="none" spellCheck={false} />
        </Field>
        <Field label="Ulangi frasa sandi" error={confirmPassphrase && confirmPassphrase !== passphrase ? 'Frasa sandi belum sama.' : undefined} required>
          <Input type="password" value={confirmPassphrase} onChange={(event) => setConfirmPassphrase(event.target.value)} maxLength={128} autoComplete="new-password" autoCapitalize="none" spellCheck={false} />
        </Field>
      </div>
      <div className="admin-not-tested"><AlertTriangle size={17} /><div><strong>Pemulihan hanya menambahkan data yang belum ada</strong><p>Baris lokal yang sudah ada tidak ditimpa. Antrean tamu yang masih tertunda mengikuti aturan sinkronisasi biasa setelah pemulihan; server tetap memeriksa akses acara.</p></div></div>
      <footer className="local-backup-actions">
        <Button icon={<ArrowDownToLine size={16} />} loading={operation === 'backup'} disabled={!user || syncing || operation !== null || passphrase.length < LOCAL_BACKUP_MIN_PASSPHRASE_LENGTH || passphrase !== confirmPassphrase} onClick={() => void createBackup()}>Buat & simpan backup</Button>
        <Button variant="secondary" icon={<ArrowUpToLine size={16} />} loading={operation === 'open'} disabled={!user || syncing || operation !== null} onClick={() => void chooseBackup()}>Pilih file untuk pulihkan</Button>
      </footer>
    </section>

    <Modal open={restoreOpen} onClose={() => { if (operation !== 'restore') clearRestore(); }} title="Pulihkan backup lokal?" description="Periksa akun dan frasa sandi sebelum data ditambahkan." size="sm">
      <div className="admin-not-tested"><AlertTriangle size={18} /><div><strong>Data yang ada tidak diganti atau dihapus</strong><p>File dibuka di perangkat ini. Pemulihan bersifat tambahan; antrean belum terkirim dapat disinkronkan sesuai aturan aplikasi ketika online.</p></div></div>
      <Field label="Frasa sandi backup" required>
        <Input type="password" value={restorePassphrase} onChange={(event) => setRestorePassphrase(event.target.value)} minLength={LOCAL_BACKUP_MIN_PASSPHRASE_LENGTH} maxLength={128} autoComplete="current-password" autoCapitalize="none" spellCheck={false} autoFocus />
      </Field>
      <div className="modal__footer"><Button variant="ghost" disabled={operation === 'restore'} onClick={clearRestore}>Batal</Button><Button loading={operation === 'restore'} disabled={operation !== null || !user || restorePassphrase.length < LOCAL_BACKUP_MIN_PASSPHRASE_LENGTH} onClick={() => void restoreBackup()}>Pulihkan ke perangkat ini</Button></div>
    </Modal>
  </>;
}
