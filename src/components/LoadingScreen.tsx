import { Logo } from './Logo';

export function LoadingScreen() {
  return <div className="loading-screen"><Logo to="/" /><div className="loading-screen__book"><span /><span /><span /></div><p>Menyiapkan buku tamu Anda...</p></div>;
}
