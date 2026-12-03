import { ArrowRight, BookOpenCheck, Check, CheckCircle2, CloudOff, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck, Sparkles } from '../icons';
import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { Button, Field, Input } from '../components/UI';
import { useApp } from '../context/AppContext';
import { getRememberMePreference, setRememberMePreference } from '../lib/auth-storage';
import { googleOAuthErrorMessage, startAndroidGoogleOAuth } from '../lib/google-oauth';
import { supabase } from '../lib/supabase';
import { Capacitor } from '@capacitor/core';

export default function Auth({ mode }: { mode: 'login' | 'register' | 'forgot' }) {
  const { user, loading, isDemo, loginDemo, notify } = useApp();
  const [name, setName] = useState('');
  const [email, setEmail] = useState(isDemo && mode === 'login' ? 'rani@demo.bukutamu.id' : '');
  const [password, setPassword] = useState(isDemo && mode === 'login' ? 'demo1234' : '');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(getRememberMePreference);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const isAndroidApp = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const googleLoginEnabled = import.meta.env.VITE_GOOGLE_ANDROID_LOGIN_ENABLED === 'true';

  useEffect(() => {
    if (new URLSearchParams(location.search).get('oauth') === 'google-error') {
      setError('Login Google dibatalkan atau belum berhasil. Silakan coba lagi.');
    }
  }, [location.search]);

  if (!loading && user && mode !== 'forgot') return <Navigate to="/app" replace />;
  const destination = (location.state as { from?: string } | null)?.from || '/app';

  const submitGoogle = async () => {
    setError('');
    setGoogleSubmitting(true);
    try {
      setRememberMePreference(rememberMe);
      await startAndroidGoogleOAuth();
    } catch (authError) {
      setError(googleOAuthErrorMessage(authError));
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    if (mode === 'register' && name.trim().length < 2) { setError('Masukkan nama lengkap Anda.'); return; }
    if (!/^\S+@\S+\.\S+$/.test(email)) { setError('Masukkan alamat email yang valid.'); return; }
    if (mode !== 'forgot' && password.length < 8) { setError('Kata sandi minimal 8 karakter.'); return; }
    setSubmitting(true);
    try {
      if (isDemo) {
        if (mode === 'forgot') { setSent(true); return; }
        loginDemo();
        notify(mode === 'register' ? 'Akun pratinjau siap' : 'Selamat datang kembali', 'Anda masuk ke mode pratinjau lokal dengan data contoh.', 'info');
        navigate(destination);
        return;
      }
      if (!supabase) throw new Error('Supabase belum dikonfigurasi.');
      if (mode === 'login') {
        setRememberMePreference(rememberMe);
        const { error: authError } = await supabase.auth.signInWithPassword({ email, password });
        if (authError) throw authError;
        window.location.assign(destination);
      } else if (mode === 'register') {
        const { data, error: authError } = await supabase.auth.signUp({ email, password, options: { data: { full_name: name.trim() } } });
        if (authError) throw authError;
        if (data.session) window.location.assign('/app');
        else setSent(true);
      } else {
        const { error: authError } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/login` });
        if (authError) throw authError;
        setSent(true);
      }
    } catch (authError) { setError(authError instanceof Error ? authError.message : 'Autentikasi belum berhasil.'); }
    finally { setSubmitting(false); }
  };

  return <div className="auth-page">
    <aside className="auth-visual"><img src="/images/event-wedding.jpg" alt="Pasangan pada acara pernikahan" /><div className="auth-visual__shade" /><div className="auth-visual__top"><Logo inverse to="/" /></div><div className="auth-quote"><span className="auth-quote__icon">“</span><blockquote>Satu buku tamu,<br />untuk setiap kunjungan.</blockquote><p>Universal Guestbook untuk kantor desa, sekolah, pesantren, perusahaan, hotel, dan berbagai acara. Formulir adaptif yang sederhana untuk semua pengunjung.</p><div className="auth-features"><span><CheckCircle2 size={15} />Mobile first · tanpa login tamu</span><span><CloudOff size={15} />Offline queue & sinkronisasi</span><span><ShieldCheck size={15} />Multi-instansi · data terisolasi</span></div></div><div className="auth-visual__footer"><div className="avatar-stack"><span className="avatar avatar--sm">NA</span><span className="avatar avatar--sm">BP</span><span className="avatar avatar--sm">RA</span></div><span>Web PWA & APK · tema Gratis dan Premium</span></div></aside>
    <main className="auth-main"><div className="auth-mobile-logo"><Logo to="/" /></div><div className="auth-card">
      {sent ? <div className="auth-sent"><span><Mail size={28} /></span><h1>{mode === 'register' ? 'Periksa email Anda' : 'Tautan pemulihan disiapkan'}</h1><p>{isDemo ? 'Ini adalah pratinjau. Tidak ada email yang benar-benar dikirim.' : mode === 'register' ? 'Jika pendaftaran berhasil, buka tautan konfirmasi yang kami kirim untuk mengaktifkan akun Anda.' : 'Jika akun dengan email tersebut terdaftar, Anda akan menerima petunjuk untuk mengatur ulang kata sandi.'}</p><Button variant="secondary" onClick={() => { setSent(false); if (mode === 'register') navigate('/login'); }}>Kembali ke halaman masuk</Button></div> : <>
        <div className="auth-heading"><span className="auth-heading__icon">{mode === 'forgot' ? <LockKeyhole size={22} /> : mode === 'register' ? <Sparkles size={22} /> : <BookOpenCheck size={22} />}</span><h1>{mode === 'forgot' ? 'Pulihkan kata sandi' : mode === 'register' ? 'Mulai catat momen Anda' : 'Selamat datang kembali'}</h1><p>{mode === 'forgot' ? 'Masukkan email akun Anda untuk menerima petunjuk pemulihan.' : mode === 'register' ? 'Satu akun untuk semua acara dan sambutan berharga.' : 'Masuk untuk mengelola acara dan buku tamu Anda.'}</p></div>
        {isDemo && <div className="auth-demo-notice"><Sparkles size={17} /><div><strong>Mode pratinjau lokal</strong><p>Gunakan kredensial demo yang sudah terisi. Tidak ada autentikasi server atau email nyata.</p></div></div>}
        {isAndroidApp && googleLoginEnabled && mode !== 'forgot' && !isDemo && <div className="auth-google-actions">
          <Button type="button" variant="secondary" size="lg" className="auth-google-button" loading={googleSubmitting} disabled={!supabase} onClick={() => void submitGoogle()}>
            <span className="auth-google-mark" aria-hidden="true">G</span>
            {mode === 'register' ? 'Daftar dengan Google' : 'Lanjutkan dengan Google'}
          </Button>
          <div className="auth-divider"><span>atau gunakan email</span></div>
        </div>}
        <form onSubmit={submit} className="auth-form">
          {mode === 'register' && <Field label="Nama lengkap" required><Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nama Anda" autoComplete="name" /></Field>}
          <Field label="Alamat email" required><div className="auth-input-icon"><Mail size={17} /><Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nama@email.com" autoComplete="email" /></div></Field>
          {mode !== 'forgot' && <Field label="Kata sandi" required><div className="auth-input-icon"><LockKeyhole size={17} /><Input type={showPassword ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Minimal 8 karakter" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /><button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></Field>}
          {mode === 'login' && <div className="auth-form-options"><label title="Nonaktifkan agar sesi hanya tersimpan pada tab ini"><input type="checkbox" checked={rememberMe} onChange={(event) => setRememberMe(event.target.checked)} /><span><Check size={11} /></span>Ingat saya</label><Link to="/forgot-password">Lupa kata sandi?</Link></div>}
          {error && <div className="auth-error" role="alert">{error}</div>}
          <Button type="submit" size="lg" loading={submitting}>{isDemo ? (mode === 'forgot' ? 'Pratinjau pemulihan' : 'Masuk ke akun demo') : mode === 'login' ? 'Masuk ke akun' : mode === 'register' ? 'Buat akun gratis' : 'Kirim tautan pemulihan'}<ArrowRight size={17} /></Button>
        </form>
        <div className="auth-switch">{mode === 'login' ? <>Belum punya akun? <Link to="/register">Daftar gratis</Link></> : mode === 'register' ? <>Sudah punya akun? <Link to="/login">Masuk di sini</Link></> : <Link to="/login">← Kembali ke halaman masuk</Link>}</div>
        {mode === 'register' && <p className="auth-terms">Dengan mendaftar, Anda menyetujui <Link to="/legal/terms">Syarat Penggunaan</Link> dan <Link to="/legal/privacy">Kebijakan Privasi</Link>.</p>}
      </>}
    </div><footer className="auth-footer"><span>© 2026 BukuTamu</span><Link to="/legal/privacy">Privasi</Link><Link to="/legal/terms">Syarat</Link><span>Bahasa Indonesia</span></footer></main>
  </div>;
}
