import { Link } from 'react-router-dom';

export function Logo({ inverse = false, compact = false, to = '/app' }: { inverse?: boolean; compact?: boolean; to?: string }) {
  const isNativeAndroid = typeof document !== 'undefined'
    && document.documentElement.dataset.appPlatform === 'android';
  const mark = isNativeAndroid
    ? '/brand/bukutamu-android-symbol.png'
    : '/brand/bukutamu-web-symbol.png';

  return (
    <Link to={to} className={`brand ${inverse ? 'brand--inverse' : ''}`} aria-label="BukuTamu, kembali ke dashboard">
      <span className="brand__mark brand__mark--asset"><img src={mark} alt="" aria-hidden="true" /></span>
      {!compact && <span className="brand__word">buku<span>tamu</span><i>.</i></span>}
    </Link>
  );
}
