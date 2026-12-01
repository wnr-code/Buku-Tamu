import { BookOpen } from 'lucide-react';
import { Link } from 'react-router-dom';

export function Logo({ inverse = false, compact = false, to = '/app' }: { inverse?: boolean; compact?: boolean; to?: string }) {
  return (
    <Link to={to} className={`brand ${inverse ? 'brand--inverse' : ''}`} aria-label="BukuTamu, kembali ke dashboard">
      <span className="brand__mark"><BookOpen size={21} strokeWidth={2.2} /><span className="brand__spark" /></span>
      {!compact && <span className="brand__word">buku<span>tamu</span><i>.</i></span>}
    </Link>
  );
}
