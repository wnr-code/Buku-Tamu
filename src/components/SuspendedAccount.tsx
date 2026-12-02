import { LockKeyhole } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Logo } from './Logo';
import { Button } from './UI';
import { useApp } from '../context/AppContext';

export function SuspendedAccount() {
  const { user, logout, notify } = useApp();
  const navigate = useNavigate();
  const signOut = async () => {
    try { await logout(); navigate('/login'); }
    catch (error) {
      notify('Logout ditunda', `${error instanceof Error ? error.message : 'Outbox belum selesai.'} Minta admin memulihkan akses sementara; jangan hapus data situs.`, 'error');
    }
  };
  return <main className="auth-main suspended-page">
    <Logo to="/" />
    <div className="auth-card auth-sent">
      <span><LockKeyhole size={29} /></span>
      <h1>Akun sedang nonaktif</h1>
      <p>Akses ke acara, data tamu, dan sinkronisasi telah diblokir. Cache perangkat tidak ditampilkan atau dihapus otomatis.</p>
      {user?.purgeAfter && <div className="auth-demo-notice"><LockKeyhole size={17} /><div><strong>Jadwal penghapusan permanen</strong><p>{new Date(user.purgeAfter).toLocaleString('id-ID')} · Hubungi admin platform untuk memulihkan akun sebelum Worker mengklaim job purge.</p></div></div>}
      <Button variant="secondary" onClick={() => void signOut()}>Keluar dari akun</Button>
      <Link to="/legal/data-deletion">Baca kebijakan penghapusan data</Link>
    </div>
  </main>;
}
