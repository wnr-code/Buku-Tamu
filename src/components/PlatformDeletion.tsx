import { AlertTriangle, CalendarDays, CheckCircle2, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatDate } from '../lib/format';
import { supabase, workerApiError, workerApiFetch } from '../lib/supabase';
import { Badge, Button, Field, Input, Modal, SearchInput } from './UI';

export interface PlatformAccountDeletionTarget {
  id: string;
  name: string;
  deletionStatus?: string;
}

interface PlatformEventRecord {
  id: string;
  ownerId: string;
  ownerName: string;
  name: string;
  slug: string;
  type: string;
  startsAt: string;
  status: string;
  guestCount: number;
}

const demoEvents: PlatformEventRecord[] = [
  { id: 'demo-event-1', ownerId: 'u-01', ownerName: 'Rani Putri', name: 'Pernikahan Nadia & Bima', slug: 'nadia-bima', type: 'Pernikahan', startsAt: '2026-12-01T14:00:00.000Z', status: 'active', guestCount: 48 },
  { id: 'demo-event-2', ownerId: 'u-02', ownerName: 'Dimas Prakoso', name: 'Pelayanan Desa Sukamaju', slug: 'pelayanan-desa', type: 'Kantor desa', startsAt: '2026-12-02T01:00:00.000Z', status: 'active', guestCount: 12 },
];

function ConfirmationField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <Field label="Ketik HAPUS untuk melanjutkan" required hint="Konfirmasi ini mencegah penghapusan karena salah sentuh.">
    <Input value={value} onChange={(event) => onChange(event.target.value)} placeholder="HAPUS" autoComplete="off" autoCapitalize="characters" />
  </Field>;
}

export function AccountPurgeModal({ account, isDemo, onClose, onCompleted }: {
  account: PlatformAccountDeletionTarget | null;
  isDemo: boolean;
  onClose: () => void;
  onCompleted: (message: string) => void;
}) {
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setConfirmation(''); setError(''); }, [account]);

  const purge = async () => {
    if (!account || confirmation !== 'HAPUS') return;
    if (isDemo) { onCompleted('Simulasi penghapusan pengguna berhasil. Tidak ada akun production yang diubah.'); return; }
    if (!supabase) return;
    setBusy(true); setError('');
    try {
      const { error: rpcError } = await supabase.rpc('schedule_platform_account_purge', { p_user_id: account.id });
      if (rpcError) throw rpcError;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Akun tidak dapat dijadwalkan untuk dihapus.');
      setBusy(false);
      return;
    }

    // Scheduling already succeeded. A Worker/network failure must not be shown as
    // though the account were untouched; cron still retries the durable job.
    try {
      const response = await workerApiFetch('/platform/purge', { method: 'POST' });
      if (!response.ok) throw await workerApiError(response, 'Antrean purge belum dapat dijalankan.');
      const { data: remaining, error: profileError } = await supabase.from('profiles').select('id').eq('id', account.id).maybeSingle();
      if (!profileError && !remaining) onCompleted('Pengguna, Auth, seluruh acara, tamu, dan media telah dihapus permanen.');
      else onCompleted('Akun telah dinonaktifkan dan antrean purge dijalankan. Muat ulang untuk melihat status terbaru.');
    } catch {
      onCompleted('Akun telah dinonaktifkan dan purge dijadwalkan segera. Worker akan memproses serta mencoba kembali melalui cron.');
    } finally { setBusy(false); }
  };

  return <Modal open={Boolean(account)} onClose={() => { if (!busy) onClose(); }} title="Hapus pengguna secara permanen?" description={account?.name} size="sm">
    <div className="form-stack">
      <div className="admin-deletion-warning"><AlertTriangle size={20} /><div><strong>Seluruh data akun akan dihapus</strong><p>Akun dinonaktifkan sekarang. Worker menghapus Auth user, semua acara, tamu, membership, serta media R2 dan Supabase Storage. Setelah proses dimulai, tindakan tidak dapat dibatalkan.</p></div></div>
      <ConfirmationField value={confirmation} onChange={setConfirmation} />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions"><Button variant="secondary" onClick={onClose} disabled={busy}>Batal</Button><Button variant="danger" icon={<Trash2 size={16} />} loading={busy} disabled={confirmation !== 'HAPUS'} onClick={() => void purge()}>Hapus pengguna</Button></div>
    </div>
  </Modal>;
}

export function PlatformEventsPanel({ isDemo, onNotice }: { isDemo: boolean; onNotice: (message: string) => void }) {
  const [events, setEvents] = useState<PlatformEventRecord[]>(isDemo ? demoEvents : []);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(!isDemo);
  const [loadError, setLoadError] = useState('');
  const [candidate, setCandidate] = useState<PlatformEventRecord | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const load = useCallback(async () => {
    if (isDemo) { setEvents(demoEvents); setLoading(false); return; }
    if (!supabase) return;
    setLoading(true); setLoadError('');
    const { data, error } = await supabase.rpc('list_platform_events', { p_limit: 100, p_offset: 0 });
    if (error) setLoadError(error.message);
    else setEvents((data || []).map((row: any) => ({
      id: row.id, ownerId: row.owner_id, ownerName: row.owner_name || 'Pengguna tanpa nama', name: row.name,
      slug: row.public_slug, type: row.event_type, startsAt: row.starts_at, status: row.status, guestCount: Number(row.guest_count),
    })));
    setLoading(false);
  }, [isDemo]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setConfirmation(''); setDeleteError(''); }, [candidate]);

  const filtered = useMemo(() => events.filter((event) => `${event.name} ${event.ownerName} ${event.slug}`.toLowerCase().includes(search.toLowerCase())), [events, search]);
  const remove = async () => {
    if (!candidate || confirmation !== 'HAPUS') return;
    setBusy(true); setDeleteError('');
    try {
      if (!isDemo) {
        const response = await workerApiFetch(`/platform/events/${candidate.id}`, { method: 'DELETE' });
        if (!response.ok) throw await workerApiError(response, 'Acara tidak dapat dihapus.');
      }
      setEvents((items) => items.filter((item) => item.id !== candidate.id));
      onNotice(isDemo ? `Acara demo “${candidate.name}” dihapus dari tampilan. Tidak ada data production yang diubah.` : `Acara “${candidate.name}”, seluruh tamu, dan medianya telah dihapus.`);
      setCandidate(null);
    } catch (reason) { setDeleteError(reason instanceof Error ? reason.message : 'Acara tidak dapat dihapus.'); }
    finally { setBusy(false); }
  };

  return <>
    <section className="admin-heading"><div><p>DATA ACARA PENGGUNA</p><h1>Acara pengguna</h1><span>Tinjau acara dan hapus data beserta tamu serta medianya tanpa impersonasi pemilik.</span></div><Button variant="secondary" icon={<RefreshCw size={16} />} onClick={() => void load()}>Muat ulang</Button></section>
    <div className="admin-toolbar"><SearchInput value={search} onChange={setSearch} placeholder="Cari acara, pemilik, atau slug..." /><Badge>{filtered.length} acara ditampilkan</Badge></div>
    {loadError && <div className="admin-demo-banner"><AlertTriangle size={16} /><span>Acara gagal dimuat: {loadError}</span><button onClick={() => void load()}><RefreshCw size={14} /></button></div>}
    <section className="admin-panel platform-events-panel">
      {loading ? <div className="admin-empty-row"><RefreshCw className="spin" size={20} /> Memuat acara pengguna…</div> : !filtered.length ? <div className="admin-empty-row"><CheckCircle2 size={20} /> Tidak ada acara yang cocok.</div> : <div className="table-wrap"><table className="data-table platform-event-table"><thead><tr><th>ACARA</th><th>PEMILIK</th><th>JADWAL</th><th>TAMU</th><th>STATUS</th><th>AKSI</th></tr></thead><tbody>{filtered.map((event) => <tr key={event.id}><td><div className="platform-event-name"><CalendarDays size={17} /><div><strong>{event.name}</strong><small>{event.type} · /e/{event.slug}</small></div></div></td><td>{event.ownerName}</td><td>{formatDate(event.startsAt, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>{event.guestCount} entri</td><td><Badge tone={event.status === 'active' ? 'green' : 'neutral'}>{event.status}</Badge></td><td><button className="admin-delete-button" aria-label={`Hapus acara ${event.name}`} onClick={() => setCandidate(event)}><Trash2 size={15} /><span>Hapus</span></button></td></tr>)}</tbody></table></div>}
    </section>
    <Modal open={Boolean(candidate)} onClose={() => { if (!busy) setCandidate(null); }} title="Hapus acara pengguna?" description={candidate?.name} size="sm">
      <div className="form-stack">
        <div className="admin-deletion-warning"><AlertTriangle size={20} /><div><strong>{candidate?.guestCount || 0} entri tamu akan ikut dihapus</strong><p>Worker membersihkan R2 dan Supabase Storage terlebih dahulu. Setelah itu acara, profil, petugas, tamu, dan tautan publiknya dihapus permanen.</p></div></div>
        <ConfirmationField value={confirmation} onChange={setConfirmation} />
        {deleteError && <p className="form-error" role="alert">{deleteError}</p>}
        <div className="modal-actions"><Button variant="secondary" onClick={() => setCandidate(null)} disabled={busy}>Batal</Button><Button variant="danger" icon={<Trash2 size={16} />} loading={busy} disabled={confirmation !== 'HAPUS'} onClick={() => void remove()}>Hapus acara</Button></div>
      </div>
    </Modal>
  </>;
}
