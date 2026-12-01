import { Check, ChevronRight, Edit3, Mail, MoreHorizontal, ShieldCheck, Trash2, UserCheck, UserPlus, UsersRound, X } from 'lucide-react';
import { useState } from 'react';
import { Avatar, Badge, Button, EmptyState, Field, Input, Modal, Select } from '../components/UI';
import { useApp } from '../context/AppContext';

export default function Team() {
  const { events, staff, selectedEvent, setSelectedEventId, inviteStaff, revokeStaff, notify, getEventPermissions } = useApp();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('staff');
  const [saving, setSaving] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const members = staff.filter((member) => member.eventId === selectedEvent?.id && member.status !== 'revoked');
  const canManageStaff = getEventPermissions(selectedEvent?.id).manageStaff;
  const invite = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedEvent || !name.trim() || !/^\S+@\S+\.\S+$/.test(email)) { notify('Data undangan belum lengkap', 'Masukkan nama dan alamat email yang valid.', 'error'); return; }
    setSaving(true);
    try {
      await inviteStaff(selectedEvent.id, name, email, {
        role: role as 'manager' | 'staff' | 'viewer',
        canManageGuests: role !== 'viewer', canExport: role === 'manager',
      });
      setInviteOpen(false); setName(''); setEmail('');
    }
    catch (error) { notify('Undangan belum dibuat', error instanceof Error ? error.message : 'Coba kembali.', 'error'); }
    finally { setSaving(false); }
  };

  return <div className="team-page">
    <section className="page-heading"><div><h2>Tim & petugas</h2><p>Atur siapa yang dapat membantu mencatat dan melihat data acara.</p></div><Button icon={<UserPlus size={18} />} onClick={() => setInviteOpen(true)} disabled={!selectedEvent || !canManageStaff}>Undang petugas</Button></section>
    <div className="team-event-selector"><div><span className="stat-icon stat-icon--green"><UsersRound size={20} /></span><div><strong>Petugas untuk acara</strong><p>Akses hanya berlaku pada acara yang dipilih</p></div></div>{!canManageStaff && <Badge>Hanya-baca</Badge>}<Select value={selectedEvent?.id || ''} onChange={(event) => setSelectedEventId(event.target.value)}>{events.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}</Select></div>
    <section className="compact-stats team-stats"><div><span className="stat-icon stat-icon--green"><UserCheck size={20} /></span><p>Petugas aktif<strong>{members.filter((member) => member.status === 'active').length}</strong></p></div><div><span className="stat-icon stat-icon--gold"><Mail size={20} /></span><p>Menunggu undangan<strong>{members.filter((member) => member.status === 'invited').length}</strong></p></div><div><span className="stat-icon stat-icon--blue"><ShieldCheck size={20} /></span><p>Dapat mengekspor<strong>{members.filter((member) => member.canExport).length}</strong></p></div></section>
    <section className="panel team-panel"><header className="panel__header"><div><h3>Daftar anggota tim</h3><p>{members.length} orang memiliki atau diundang untuk memperoleh akses</p></div></header>{members.length ? <div className="table-wrap"><table className="data-table team-table"><thead><tr><th>PETUGAS</th><th>PERAN</th><th>IZIN AKSES</th><th>STATUS</th><th>DIUNDANG</th><th><span className="sr-only">Aksi</span></th></tr></thead><tbody>{members.map((member) => <tr key={member.id}><td><div className="guest-cell"><Avatar name={member.name} /><div><strong>{member.name}</strong><small>{member.email}</small></div></div></td><td><Badge tone={member.role === 'manager' ? 'gold' : member.role === 'viewer' ? 'neutral' : 'blue'}>{member.role === 'manager' ? 'Pengelola' : member.role === 'viewer' ? 'Pengamat' : 'Petugas'}</Badge></td><td><div className="permission-list"><span className={member.canManageGuests ? 'allowed' : ''}>{member.canManageGuests ? <Check size={12} /> : <X size={12} />}Kelola tamu</span><span className={member.canExport ? 'allowed' : ''}>{member.canExport ? <Check size={12} /> : <X size={12} />}Ekspor</span></div></td><td><Badge tone={member.status === 'active' ? 'green' : 'gold'} dot>{member.status === 'active' ? 'Aktif' : 'Diundang'}</Badge></td><td><span className="muted-cell">{new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(member.invitedAt))}</span></td><td className="row-menu-cell">{canManageStaff && <><button className="row-action" aria-label={`Aksi untuk ${member.name}`} onClick={() => setMenu(menu === member.id ? null : member.id)}><MoreHorizontal size={18} /></button>{menu === member.id && <div className="row-menu"><button onClick={() => { notify('Pengaturan izin', 'Pilih peran melalui undangan baru atau cabut akses lalu undang kembali.', 'info'); setMenu(null); }}><Edit3 size={15} />Ubah izin</button><button className="danger" onClick={() => { void revokeStaff(member.id).catch((error) => notify('Akses belum dicabut', error instanceof Error ? error.message : 'Coba kembali.', 'error')); setMenu(null); }}><Trash2 size={15} />Cabut akses</button></div>}</>}</td></tr>)}</tbody></table></div> : <EmptyState icon={<UsersRound size={27} />} title="Belum ada petugas" description="Undang petugas untuk membantu pencatatan pada acara ini." action={canManageStaff ? <Button onClick={() => setInviteOpen(true)}>Undang petugas</Button> : undefined} />}</section>
    <section className="permission-info"><ShieldCheck size={22} /><div><h3>Akses dibatasi per acara</h3><p>Petugas tidak dapat membuka acara lain atau data pengguna lain. Pencabutan akses diverifikasi oleh Row Level Security di Supabase, bukan hanya disembunyikan dari tampilan.</p></div><button onClick={() => notify('Hak akses', 'Migrasi RLS tersedia di supabase/migrations. Pengujian dua tenant harus dijalankan sebelum rilis.', 'info')}>Pelajari keamanan<ChevronRight size={15} /></button></section>
    <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="Undang petugas" description={selectedEvent ? `Berikan akses ke ${selectedEvent.name}` : ''} size="sm"><form onSubmit={invite} className="form-stack"><Field label="Nama petugas" required><Input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Nama lengkap" /></Field><Field label="Alamat email" required hint="Undangan akan dikaitkan ke akun dengan email ini"><Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nama@email.com" /></Field><Field label="Peran"><Select value={role} onChange={(event) => setRole(event.target.value)}><option value="staff">Petugas — catat dan kelola tamu</option><option value="manager">Pengelola — kelola tamu dan ekspor</option><option value="viewer">Pengamat — hanya lihat rekap</option></Select></Field><div className="role-explanation"><UserCheck size={18} /><div><strong>{role === 'manager' ? 'Pengelola acara' : role === 'viewer' ? 'Pengamat' : 'Petugas pencatat'}</strong><p>{role === 'manager' ? 'Dapat mencatat, mengubah, dan mengekspor data tamu.' : role === 'viewer' ? 'Hanya dapat melihat rekap; tidak dapat mengubah catatan.' : 'Dapat mencatat dan mengelola tamu, tanpa akses ekspor.'}</p></div></div><div className="modal__footer"><Button type="button" variant="ghost" onClick={() => setInviteOpen(false)}>Batal</Button><Button type="submit" loading={saving} icon={<Mail size={16} />}>Kirim undangan</Button></div></form></Modal>
  </div>;
}
