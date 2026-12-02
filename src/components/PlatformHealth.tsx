import { Activity, AlertTriangle, CheckCircle2, CircleGauge, Cloud, Database, RefreshCw, Server, Settings, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDate } from '../lib/format';
import { parsePlatformHealth, type HealthServiceKey, type PlatformHealth, type ServiceHealth } from '../lib/health';
import { workerApiError, workerApiFetch } from '../lib/supabase';
import { Badge, Button } from './UI';

const serviceMetadata: Record<HealthServiceKey, { name: string; icon: typeof Database }> = {
  postgres: { name: 'Supabase PostgreSQL', icon: Database },
  auth: { name: 'Supabase Auth', icon: ShieldCheck },
  worker: { name: 'Cloudflare Public API', icon: Cloud },
  storage: { name: 'Cloudflare R2', icon: Server },
  config: { name: 'Konfigurasi KV', icon: Settings },
  rateLimit: { name: 'Rate limit KV', icon: CircleGauge },
};

function demoHealth(): PlatformHealth {
  const service = (latencyMs: number): ServiceHealth => ({ operational: true, latencyMs });
  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    services: { postgres: service(42), auth: service(68), worker: service(31), storage: service(54), config: service(18), rateLimit: service(19) },
  };
}

export default function PlatformHealthPanel({ isDemo, compact = false, refreshKey = 0, onOpen }: {
  isDemo: boolean;
  compact?: boolean;
  refreshKey?: number;
  onOpen?: () => void;
}) {
  const [health, setHealth] = useState<PlatformHealth | null>(isDemo ? demoHealth() : null);
  const [loading, setLoading] = useState(!isDemo);
  const [error, setError] = useState('');
  const [localRefresh, setLocalRefresh] = useState(0);
  const [roundTripMs, setRoundTripMs] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    if (isDemo) {
      setHealth(demoHealth());
      setLoading(false);
      setError('');
      return () => { active = false; };
    }
    setLoading(true);
    setError('');
    const startedAt = performance.now();
    void workerApiFetch('/platform/health', { headers: { Accept: 'application/json' } }).then(async (response) => {
      if (!response.ok) throw await workerApiError(response, `Health check gagal (${response.status}).`);
      const parsed = parsePlatformHealth(await response.json());
      if (!parsed) throw new Error('Respons health check tidak lengkap.');
      if (active) {
        setHealth(parsed);
        setRoundTripMs(Math.max(0, Math.round(performance.now() - startedAt)));
      }
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Health check tidak dapat dijalankan.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [isDemo, localRefresh, refreshKey]);

  const keys: HealthServiceKey[] = compact ? ['postgres', 'auth', 'worker', 'storage'] : ['postgres', 'auth', 'worker', 'storage', 'config', 'rateLimit'];
  const summary = loading && !health ? 'Pemeriksaan sedang berjalan' : error ? health ? 'Pemeriksaan terbaru gagal; hasil sebelumnya ditampilkan' : 'Health check belum berhasil' : health?.ok ? 'Semua layanan yang diperiksa operasional' : 'Sebagian layanan perlu diperiksa';
  const checkedLabel = isDemo ? 'Data demo' : health ? `Diperiksa ${formatDate(health.checkedAt, { dateStyle: 'medium', timeStyle: 'short' })}` : 'Belum ada hasil pemeriksaan';

  return <section className={`admin-panel system-health-card ${compact ? '' : 'system-health-card--full'}`}>
    <header><div><h3>Kesehatan sistem</h3><p>{isDemo ? 'Status layanan pada data demo' : 'Probe read-only terhadap layanan production'}</p></div><Activity size={19} /></header>
    <div className={`system-health-summary ${health?.ok && !error ? 'system-health-summary--ok' : ''}`} role="status"><i />{isDemo ? 'Semua sistem operasional (demo)' : summary}</div>
    {keys.map((key) => {
      const service = health?.services[key];
      const value = service ? service.operational ? 'Operasional' : 'Gangguan' : loading ? 'Memeriksa…' : 'Belum diperiksa';
      const latency = key === 'worker' && roundTripMs !== null && !isDemo ? roundTripMs : service?.latencyMs;
      return <HealthRow key={key} icon={serviceMetadata[key].icon} name={serviceMetadata[key].name} value={value} latency={latency === undefined ? '—' : `${latency} ms`} />;
    })}
    {error && <div className="system-health-error" role="alert"><AlertTriangle size={16} /><span>{error}{health ? ' Hasil sebelumnya tetap ditampilkan.' : ''}</span></div>}
    <footer><span>{checkedLabel}</span><Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} loading={loading} onClick={() => setLocalRefresh((value) => value + 1)}>Periksa ulang</Button>{onOpen && <button onClick={onOpen}>Lihat status</button>}</footer>
  </section>;
}

function HealthRow({ icon: Icon, name, value, latency }: { icon: typeof Database; name: string; value: string; latency: string }) {
  const operational = value === 'Operasional';
  const checking = value === 'Memeriksa…';
  return <div className="health-row"><span><Icon size={18} /></span><div><strong>{name}</strong><small><i className={operational ? '' : 'unknown'} />{value}</small></div><Badge>{latency}</Badge>{operational ? <CheckCircle2 size={16} /> : checking ? <RefreshCw size={16} className="spin" /> : <AlertTriangle size={16} />}</div>;
}
