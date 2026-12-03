import { Info } from '../icons';

export function LegacyEventLimitWarning({ limit }: { limit: number }) {
  return <div className="event-legacy-limit-warning" role="status">
    <Info size={17} />
    <span>Server yang terhubung masih melaporkan batas Free lama ({limit} acara). Aplikasi tidak memakai angka ini sebagai kuota paket, tetapi RPC pembuatan acara masih dapat menolak permintaan sampai aturan backend diselaraskan. Acara yang sudah ada tetap aman.</span>
  </div>;
}
