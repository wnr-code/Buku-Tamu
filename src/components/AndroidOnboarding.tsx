import { useState, type CSSProperties } from 'react';
import { ArrowRight } from '../icons';
import { Button } from './UI';

const QR_PATTERN = [
  '1111101', '1000101', '1011101', '1000101', '1011101', '1000001', '1111111',
];

function GuestArt() {
  const rows = [
    { color: '#0b9a9c', width: 92 },
    { color: '#d89c3c', width: 118 },
    { color: '#2f6fb4', width: 80 },
  ];
  return (
    <svg viewBox="0 0 300 240" role="img" aria-label="Daftar tamu bertambah satu per satu">
      <rect x="30" y="26" width="240" height="190" rx="22" fill="#fff" stroke="#d3e1ec" strokeWidth="2" />
      <rect x="54" y="50" width="96" height="11" rx="5.5" fill="#102b54" />
      {rows.map((row, index) => (
        <g key={row.color} className="ob-row" style={{ animationDelay: `${0.2 + index * 0.35}s` } as CSSProperties}>
          <circle cx="68" cy={94 + index * 42} r="13" fill={row.color} />
          <rect x="92" y={88 + index * 42} width={row.width} height="9" rx="4.5" fill="#8aa3b8" />
          <rect x="92" y={102 + index * 42} width={row.width * 0.6} height="7" rx="3.5" fill="#c3d3e0" />
          <circle className="ob-pop" style={{ animationDelay: `${0.5 + index * 0.35}s` } as CSSProperties} cx="240" cy={94 + index * 42} r="11" fill="#e4f6f5" />
          <path className="ob-pop" style={{ animationDelay: `${0.5 + index * 0.35}s` } as CSSProperties} d={`M234 ${94 + index * 42} l4 4 l8 -8`} fill="none" stroke="#0b9a9c" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      ))}
      <circle className="ob-pop" style={{ animationDelay: '1.6s' } as CSSProperties} cx="236" cy="200" r="20" fill="#0b9a9c" />
      <path className="ob-pop" style={{ animationDelay: '1.6s' } as CSSProperties} d="M236 191 V209 M227 200 H245" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function OfflineArt() {
  return (
    <svg viewBox="0 0 300 240" role="img" aria-label="Catatan disimpan di ponsel lalu dikirim saat online">
      <rect x="84" y="24" width="112" height="190" rx="20" fill="#fff" stroke="#17365c" strokeWidth="3" />
      <rect x="112" y="42" width="56" height="7" rx="3.5" fill="#c3d3e0" />
      <rect x="100" y="66" width="80" height="34" rx="10" fill="#e9f3f9" />
      <rect x="100" y="110" width="80" height="34" rx="10" fill="#e9f3f9" />
      <rect x="100" y="154" width="80" height="34" rx="10" fill="#e4f6f5" />
      <circle className="ob-pulse" cx="114" cy="171" r="6" fill="#0b9a9c" />
      <rect x="126" y="167" width="44" height="7" rx="3.5" fill="#0b9a9c" opacity=".55" />
      <path className="ob-flow" d="M200 150 C 226 150, 226 96, 240 96" fill="none" stroke="#2f6fb4" strokeWidth="3" strokeDasharray="7 9" strokeLinecap="round" />
      <path d="M232 62 C 232 50, 252 46, 256 58 C 268 56, 274 74, 262 80 H 236 C 224 80, 224 62, 232 62 Z" fill="#dce8f2" stroke="#9fb3c4" strokeWidth="2.5" />
      <path d="M238 72 L266 96 M266 72 L238 96" stroke="#c4553d" strokeWidth="3" strokeLinecap="round" opacity="0" className="ob-fade-in" style={{ animationDelay: '0.4s' } as CSSProperties} />
    </svg>
  );
}

function QrArt() {
  const cells = QR_PATTERN.flatMap((row, y) => row.split('').map((cell, x) => (cell === '1' ? { x, y } : null))).filter(Boolean) as { x: number; y: number }[];
  return (
    <svg viewBox="0 0 300 240" role="img" aria-label="Kode QR dipindai untuk membuka formulir tamu">
      <rect x="74" y="20" width="152" height="200" rx="20" fill="#fff" stroke="#d3e1ec" strokeWidth="2" />
      <g transform="translate(100 46)">
        {cells.map((cell) => <rect key={`${cell.x}-${cell.y}`} x={cell.x * 16} y={cell.y * 16} width="13" height="13" rx="2.5" fill="#102b54" />)}
      </g>
      <rect className="ob-scan" x="90" y="48" width="120" height="3" rx="1.5" fill="#0b9a9c" />
    </svg>
  );
}

function BackupArt() {
  return (
    <svg viewBox="0 0 300 240" role="img" aria-label="Cadangan dilindungi kata sandi">
      <path d="M150 30 L226 58 V120 C226 168 194 200 150 218 C106 200 74 168 74 120 V58 Z" fill="#e6f6f6" stroke="#0b9a9c" strokeWidth="5" pathLength="1" className="ob-draw" />
      <path d="M122 124 L144 146 L184 102" fill="none" stroke="#087981" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" pathLength="1" className="ob-draw ob-draw--late" />
      <rect x="236" y="150" width="34" height="28" rx="6" fill="#102b54" className="ob-drop" />
      <path d="M243 150 V142 C243 134 263 134 263 142 V150" fill="none" stroke="#102b54" strokeWidth="4" className="ob-drop" />
    </svg>
  );
}

const SLIDES = [
  { id: 'catat', title: 'Catat tamu dengan cepat', body: 'Tambahkan tamu dari ponsel dalam hitungan detik. Daftar tamu langsung terlihat di acara Anda.', Art: GuestArt },
  { id: 'offline', title: 'Tetap mencatat tanpa sinyal', body: 'Catatan disimpan di perangkat saat offline dan dikirim saat koneksi kembali.', Art: OfflineArt },
  { id: 'qr', title: 'Bagikan lewat QR', body: 'Tamu memindai QR lalu mengisi formulir sendiri. Tampilkan QR di layar atau bagikan tautannya.', Art: QrArt },
  { id: 'cadangan', title: 'Cadangan terlindungi', body: 'Buat cadangan terenkripsi dari Pengaturan, dilindungi kata sandi yang Anda tentukan sendiri.', Art: BackupArt },
];

export function AndroidOnboarding({ onFinish }: { onFinish: () => void }) {
  const [index, setIndex] = useState(0);
  const slide = SLIDES[index];
  const last = index === SLIDES.length - 1;
  const Art = slide.Art;

  return (
    <section className="onboarding" aria-roledescription="carousel" aria-label="Pengenalan BukuTamu">
      <header className="onboarding__top">
        <span className="onboarding__brand">BukuTamu</span>
        {!last && <button type="button" className="onboarding__skip" onClick={onFinish}>Lewati</button>}
      </header>
      <div className="onboarding__art" key={`art-${slide.id}`}>
        <Art />
      </div>
      <div className="onboarding__copy" aria-live="polite">
        <h1 key={`title-${slide.id}`}>{slide.title}</h1>
        <p key={`body-${slide.id}`}>{slide.body}</p>
      </div>
      <div className="onboarding__dots" role="tablist" aria-label="Halaman pengenalan">
        {SLIDES.map((item, position) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={position === index}
            aria-label={`Halaman ${position + 1}: ${item.title}`}
            className={position === index ? 'active' : ''}
            onClick={() => setIndex(position)}
          />
        ))}
      </div>
      <footer className="onboarding__actions">
        {index > 0
          ? <Button variant="ghost" size="lg" onClick={() => setIndex(index - 1)}>Kembali</Button>
          : <span />}
        {last
          ? <Button size="lg" onClick={onFinish} icon={<ArrowRight size={18} />}>Mulai</Button>
          : <Button size="lg" onClick={() => setIndex(index + 1)} icon={<ArrowRight size={18} />}>Lanjut</Button>}
      </footer>
    </section>
  );
}
