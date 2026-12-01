import { ArrowLeft, BookOpenCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';

export default function NotFound() {
  return <div className="not-found"><Logo to="/" /><div><span><BookOpenCheck size={32} /></span><p>404</p><h1>Halaman tidak ditemukan</h1><p>Tautan mungkin sudah berubah atau halaman tidak tersedia.</p><Link to="/app" className="button button--primary button--md"><ArrowLeft size={16} />Kembali ke dashboard</Link></div></div>;
}
