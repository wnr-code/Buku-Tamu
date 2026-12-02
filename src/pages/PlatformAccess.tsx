import { ArrowLeft, ArrowRight, LockKeyhole, ShieldCheck, Sparkles } from 'lucide-react';
import { Navigate, useNavigate } from 'react-router-dom';
import { LoadingScreen } from '../components/LoadingScreen';
import { Badge, Button } from '../components/UI';
import { useApp } from '../context/AppContext';
import { canAccessPlatform, isPlatformPreviewActive, startPlatformPreview, stopPlatformPreview } from '../lib/platform-access';

export default function PlatformAccess() {
  const { user, loading, isDemo, loginDemo } = useApp();
  const navigate = useNavigate();
  const previewActive = isDemo && isPlatformPreviewActive();

  if (loading) return <LoadingScreen />;
  if (user && canAccessPlatform(user.role, isDemo, previewActive)) return <Navigate to="/platform" replace />;

  const enterPreview = () => {
    loginDemo();
    startPlatformPreview();
    navigate('/platform', { replace: true });
  };
  const enterUserWorkspace = () => {
    stopPlatformPreview();
    if (isDemo) {
      loginDemo();
      navigate('/app', { replace: true });
    } else {
      navigate(user ? '/app' : '/login', { replace: true });
    }
  };
  const enterAdminLogin = () => {
    stopPlatformPreview();
    navigate('/login', { replace: true, state: { from: '/platform' } });
  };

  return <main className="platform-access">
    <section className="platform-access__card" aria-labelledby="platform-access-title">
      <header className="platform-access__brand">
        <span><ShieldCheck size={27} /></span>
        <div><strong>BukuTamu</strong><small>CONTROL CENTER</small></div>
        <Badge tone="gold">SUPER ADMIN</Badge>
      </header>
      <div className="platform-access__body">
        <p className="platform-access__eyebrow">AREA KHUSUS · TERPISAH DARI DASHBOARD PENGGUNA</p>
        <h1 id="platform-access-title">{isDemo ? 'Pratinjau Super Admin' : 'Akses Super Admin'}</h1>
        <p className="platform-access__intro">Ini bukan halaman pengelolaan acara pengguna. Area ini khusus untuk operasional platform, entitlement pengguna, diagnostik, dan status sistem.</p>
        <div className="platform-access__notice">
          {isDemo ? <Sparkles size={21} /> : <LockKeyhole size={21} />}
          <div>
            <strong>{isDemo ? 'Mode admin terpisah dengan data contoh' : 'Role diverifikasi oleh server'}</strong>
            <p>{isDemo
              ? 'Saat preview aktif, dashboard pengguna tidak dapat dibuka sampai Anda memilih Keluar dari preview admin. Tidak ada tindakan pada pengguna nyata.'
              : user
                ? 'Akun yang sedang aktif tidak memiliki role platform_admin. Kembali ke dashboard pengguna untuk melanjutkan pengelolaan acara.'
                : 'Masuk menggunakan akun Super Admin. Pengguna owner atau staff akan dikembalikan ke dashboard pengguna.'}</p>
          </div>
        </div>
        <div className="platform-access__actions">
          {isDemo
            ? <Button size="lg" className="platform-access__primary" onClick={enterPreview}>Masuk ke pratinjau admin<ArrowRight size={18} /></Button>
            : !user && <Button size="lg" className="platform-access__primary" onClick={enterAdminLogin}>Masuk dengan akun admin<ArrowRight size={18} /></Button>}
          <Button size="lg" variant="secondary" className="platform-access__secondary" onClick={enterUserWorkspace}><ArrowLeft size={17} />{user || isDemo ? 'Kembali ke dashboard pengguna' : 'Masuk sebagai pengguna'}</Button>
        </div>
      </div>
      <footer><ShieldCheck size={15} />Tanpa impersonasi pelanggan · Tanpa menu acara di area admin</footer>
    </section>
  </main>;
}
