import { AlertTriangle, CheckCircle2, ExternalLink, KeyRound, RefreshCw, Save, ShieldCheck } from '../icons';
import { useEffect, useState } from 'react';
import { Badge, Button } from './UI';
import { workerApiError, workerApiFetch } from '../lib/supabase';

interface GooglePlayProvider {
  provider: 'google_play';
  enabled: boolean;
  public_config: Record<string, unknown>;
  updated_at: string;
  serverConfigured: boolean;
  checkoutImplemented: boolean;
  operational: boolean;
}

interface PaymentResponse { providers: GooglePlayProvider[] }

const googlePlayDocs = [
  { label: 'Panduan Google Play Billing', url: 'https://developer.android.com/google/play/billing' },
  { label: 'Referensi verifikasi pembelian', url: 'https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.subscriptionsv2/get' },
];

function readinessMessage(provider: GooglePlayProvider): string {
  if (!provider.checkoutImplemented) return 'Checkout Google Play belum tersedia pada Worker.';
  if (!provider.serverConfigured) return 'Worker belum membaca konfigurasi valid. Simpan GOOGLE_PLAY_SERVICE_ACCOUNT_JSON sebagai Cloudflare Secret dan GOOGLE_PLAY_PACKAGE_NAME=id.bukutamu.app sebagai Variable. GOOGLE_PLAY_CONFIG_VERIFIED sudah tidak digunakan; setelah menyimpan, muat ulang status.';
  return '';
}

export default function PaymentSettings({ isDemo, onSaved }: { isDemo: boolean; onSaved: (message: string) => void }) {
  const [provider, setProvider] = useState<GooglePlayProvider | null>(null);
  const [loading, setLoading] = useState(!isDemo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    if (isDemo) { setLoading(false); return; }
    setLoading(true);
    setError('');
    try {
      const response = await workerApiFetch('/platform/payments');
      if (!response.ok) throw await workerApiError(response, 'Status Google Play belum dapat dimuat.');
      const data = await response.json() as PaymentResponse;
      setProvider(data.providers?.find((item) => item.provider === 'google_play') || null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Status Google Play belum dapat dimuat.');
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, [isDemo]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (enabled: boolean) => {
    if (!provider || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await workerApiFetch('/platform/payments', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'google_play', enabled, publicConfig: provider.public_config || {} }),
      });
      if (!response.ok) throw await workerApiError(response, 'Google Play tidak dapat diperbarui.');
      const data = await response.json() as PaymentResponse;
      const updatedProvider = data.providers?.find((item) => item.provider === 'google_play');
      if (!updatedProvider) throw new Error('Worker tidak mengembalikan status Google Play terbaru.');
      setProvider(updatedProvider);
      onSaved(`Google Play ${enabled ? 'diaktifkan' : 'dinonaktifkan'} melalui Worker.`);
    } catch (reason) {
      // Keep the actionable error visible; reloading here used to clear it immediately.
      setError(reason instanceof Error ? reason.message : 'Google Play tidak dapat diperbarui.');
    } finally { setBusy(false); }
  };

  const canEnable = Boolean(provider?.serverConfigured && provider.checkoutImplemented);
  const statusLabel = provider?.operational ? 'Aktif' : provider?.enabled ? 'Perlu pemeriksaan' : 'Nonaktif';
  const statusTone = provider?.operational ? 'green' : provider?.enabled ? 'gold' : 'neutral';
  const blockMessage = provider && (!provider.enabled || !provider.serverConfigured) ? readinessMessage(provider) : '';

  return <section className="payment-settings" aria-label="Google Play Billing">
    <div className="payment-settings__heading">
      <div>
        <span className="payment-settings__eyebrow">PEMBAYARAN APLIKASI</span>
        <h3>Google Play Billing</h3>
        <p>Panel ini hanya mengaktifkan provider dan mencatat persetujuan Super Admin; tidak memproses pembayaran. Checkout hanya tersedia di aplikasi Android—Web/PWA tidak memiliki checkout. Untuk uji transaksi, gunakan app dari track internal Google Play.</p>
      </div>
      <Button type="button" variant="ghost" size="sm" icon={<RefreshCw size={16} />} onClick={() => void load()} disabled={loading || isDemo}>
        Muat ulang status
      </Button>
    </div>
    {isDemo && <div className="payment-settings__notice payment-settings__notice--warning"><AlertTriangle size={18} /><div><strong>Mode pratinjau</strong><p>Pratinjau tidak membaca atau mengubah konfigurasi production. Gunakan sesi Super Admin production.</p></div></div>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading ? <p className="payment-settings__loading" role="status"><RefreshCw size={16} className="spin" />Memeriksa status server…</p> : !isDemo && !provider
      ? <div className="payment-settings__notice payment-settings__notice--warning"><AlertTriangle size={18} /><div><strong>Status pembayaran belum tersedia</strong><p>Worker belum mengembalikan konfigurasi Google Play. Muat ulang; jika tetap gagal, periksa deployment Worker.</p></div></div>
      : !isDemo && provider && <article className="payment-provider">
        <header className="payment-provider__header">
          <div><h4>Provider tunggal · prepaid</h4><p>Pembelian dan pemulihan diverifikasi langsung oleh server ke Google Play Developer API.</p></div>
          <Badge tone={statusTone}>{statusLabel}</Badge>
        </header>

        <div className="payment-provider__readiness" aria-label="Status kesiapan Google Play">
          <div className="payment-provider__readiness-item">
            {provider.serverConfigured ? <CheckCircle2 size={19} /> : <KeyRound size={19} />}
            <div><span>Credential &amp; package</span><strong>{provider.serverConfigured ? 'Binding terdeteksi; package cocok' : 'Belum siap'}</strong></div>
          </div>
          <div className="payment-provider__readiness-item">
            {provider.enabled ? <CheckCircle2 size={19} /> : <ShieldCheck size={19} />}
            <div><span>Persetujuan Super Admin</span><strong>{provider.enabled ? 'Diaktifkan & tercatat di audit' : 'Dicatat saat diaktifkan'}</strong></div>
          </div>
        </div>

        <div className="payment-settings__notice">
          <ShieldCheck size={18} />
          <div><strong>Verifikasi langsung melalui Developer API</strong><p>RTDN/Pub/Sub tidak digunakan atau diperlukan. Pemeriksaan format credential di atas tidak membuktikan akses API atau transaksi internal-test: lakukan keduanya sebelum mengaktifkan. Tombol ini mencatat persetujuan Super Admin di audit; produk, base plan, dan harga Play Console tidak diubah.</p></div>
        </div>

        <div className="payment-provider__links">{googlePlayDocs.map((doc) => <a key={doc.url} href={doc.url} target="_blank" rel="noreferrer">{doc.label}<ExternalLink size={14} /></a>)}</div>

        <Button type="button" size="md" variant={provider.enabled ? 'secondary' : 'primary'} icon={<Save size={16} />} loading={busy}
          disabled={busy || (!provider.enabled && !canEnable)}
          onClick={() => void save(!provider.enabled)}>
          {provider.enabled ? 'Nonaktifkan Google Play' : 'Aktifkan Google Play'}
        </Button>
        {blockMessage && <p className="payment-provider__blocked" role="status"><AlertTriangle size={15} />{blockMessage}</p>}
      </article>}
  </section>;
}
