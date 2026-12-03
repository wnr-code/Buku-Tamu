import { BookOpenCheck, Check, CheckCircle2, ChevronRight, Heart, MapPin, QrCode, Search, ShieldCheck, Sparkles, UsersRound } from '../icons';
import { QRCodeCanvas } from 'qrcode.react';
import { themeVariables, type ThemeDefinition, type ThemePreviewMode } from '../lib/themes';

export function ThemePreview({ theme, mode = 'form', eventName = 'Acara Istimewa', compact = false }: {
  theme: ThemeDefinition;
  mode?: ThemePreviewMode;
  eventName?: string;
  compact?: boolean;
}) {
  return <div
    className={`theme-preview theme-preview--${mode} ${compact ? 'theme-preview--compact' : ''}`}
    style={themeVariables(theme)}
    data-motif={theme.motif}
    role="img"
    aria-label={`Preview ${mode} tema ${theme.name}`}
  >
    <div className="theme-preview__motif" aria-hidden="true"><i /><i /><i /></div>
    <div className="theme-preview__top"><span className="theme-preview__brand"><Heart size={compact ? 10 : 13} />bukutamu.</span><ShieldCheck size={compact ? 10 : 14} /></div>
    {mode === 'form' && <>
      <div className="theme-preview__hero"><span>BUKU TAMU · {theme.category.toUpperCase()}</span><strong>{eventName}</strong><small><MapPin size={compact ? 8 : 11} />Pendopo Agung · 10.00 WIB</small></div>
      <div className="theme-preview__form"><span className="theme-preview__welcome">Selamat datang</span><div className="theme-preview__field"><small>Nama Anda / rombongan</small><span>Nama tamu</span></div><div className="theme-preview__row"><div className="theme-preview__field"><small>Jumlah hadir</small><span>2 orang</span></div><div className="theme-preview__counter">− <b>2</b> +</div></div><div className="theme-preview__button">Kirim konfirmasi <ChevronRight size={compact ? 10 : 14} /></div></div>
    </>}
    {mode === 'checkin' && <>
      <div className="theme-preview__checkin-heading"><div><small>PENERIMAAN TAMU</small><strong>{eventName}</strong></div><span><UsersRound size={compact ? 13 : 18} />48</span></div>
      <div className="theme-preview__search"><Search size={compact ? 11 : 15} /><span>Cari nama tamu...</span><kbd>⌘ K</kbd></div>
      <div className="theme-preview__guest"><span>RA</span><div><strong>Rani & Keluarga</strong><small>Keluarga mempelai · 2 orang</small></div><i><Check size={compact ? 10 : 14} /></i></div>
      <div className="theme-preview__guest"><span>DP</span><div><strong>Dimas Prakoso</strong><small>Teman kantor · 1 orang</small></div><button>Check-in</button></div>
      <div className="theme-preview__checkin-bottom"><span><i />Tersimpan di perangkat</span><b>Catat tamu +</b></div>
    </>}
    {mode === 'success' && <div className="theme-preview__success"><span className="theme-preview__seal"><Check size={compact ? 25 : 38} /></span><small>TERIMA KASIH</small><strong>Kehadiran Anda<br />sangat berarti</strong><p>Catatan kehadiran dan doa Anda telah tercatat dengan aman.</p><div><CheckCircle2 size={compact ? 13 : 18} /><span>Berhasil dikirim<small>2 orang · Baru saja</small></span></div><Sparkles className="theme-preview__spark" size={compact ? 19 : 28} /></div>}
    {mode === 'signage' && <div className="theme-preview__signage"><span className="theme-preview__signage-icon"><BookOpenCheck size={compact ? 20 : 29} /></span><small>SELAMAT DATANG</small><strong>Pindai untuk<br />mengisi buku tamu</strong><div className="theme-preview__qr"><QRCodeCanvas value={`https://bukutamu.local/e/preview?theme=${theme.id}`} size={compact ? 80 : 128} bgColor={theme.colors.surface} fgColor={theme.colors.foreground} level="M" marginSize={1} /></div><p>Arahkan kamera ponsel Anda pada QR code.<br />Petugas kami siap membantu.</p><span className="theme-preview__signage-event"><QrCode size={compact ? 10 : 14} />{eventName}</span></div>}
  </div>;
}
