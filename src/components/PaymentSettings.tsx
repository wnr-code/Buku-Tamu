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
  verificationAvailable: boolean;
  readinessAcknowledged: boolean;
  checkoutImplemented: boolean;
  operational: boolean;
}

interface PaymentResponse { providers: GooglePlayProvider[] }

const googlePlayDocs = [
  { label: 'Google Play Billing', url: 'https://developer.android.com/google/play/billing' },
  { label: 'Subscriptions v2 API', url: 'https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.subscriptionsv2/get' },
];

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
    if (!provider) return;
    setBusy(true);
    setError('');
    try {
      const response = await workerApiFetch('/platform/payments', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'google_play', enabled, publicConfig: provider.public_config || {} }),
      });
      if (!response.ok) throw await workerApiError(response, 'Konfigurasi Google Play tidak disimpan.');
      const data = await response.json() as PaymentResponse;
      setProvider(data.providers?.find((item) => item.provider === 'google_play') || null);
      onSaved(`Google Play ${enabled ? 'diaktifkan' : 'dinonaktifkan'} setelah validasi Worker dan database.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Konfigurasi Google Play tidak disimpan.');
      await load();
    } finally { setBusy(false); }
  };

  return <section className="payment-settings" aria-label="Google Play Billing">
    <div className="payment-settings__heading">
      <div><h3>Pembayaran Google Play</h3><p>Google Play adalah satu-satunya provider. Credential tetap di server dan tidak dikirim ke browser atau APK.</p></div>
      <Button variant="ghost" size="sm" icon={<RefreshCw size={16} />} onClick={() => void load()} disabled={loading || isDemo}>Muat ulang</Button>
    </div>
    {isDemo && <div className="admin-not-tested"><AlertTriangle size={20} /><div><strong>Pratinjau tidak menyimpan konfigurasi</strong><p>Masuk dengan Super Admin production untuk membaca status Worker yang sebenarnya.</p></div></div>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading ? <p>Memeriksa konfigurasi server…</p> : !isDemo && !provider
      ? <div className="admin-not-tested"><AlertTriangle size={20} /><div><strong>Konfigurasi Google Play tidak ditemukan</strong><p>Pastikan migration pembayaran Google Play telah diterapkan. Tidak ada provider lain yang dapat dikonfigurasi.</p></div></div>
      : !isDemo && provider && <article className="payment-provider">
        <header>
          <div><h4>Google Play Billing · prepaid</h4><p>Pembelian dan pemulihan diverifikasi server melalui Google Play Developer API.</p></div>
          <Badge tone={provider.operational ? 'green' : 'neutral'}>{provider.operational ? 'Checkout aktif' : provider.enabled ? 'Tidak operasional' : 'Nonaktif'}</Badge>
        </header>
        <div className="payment-provider__server">
          {provider.verificationAvailable ? <CheckCircle2 size={17} /> : <KeyRound size={17} />}
          <span>Developer API + service account: <strong>{provider.verificationAvailable ? 'terkonfigurasi (akses nyata belum diuji di sini)' : 'belum lengkap'}</strong></span>
        </div>
        <div className="payment-provider__server">
          {provider.readinessAcknowledged ? <CheckCircle2 size={17} /> : <KeyRound size={17} />}
          <span>Pengakuan readiness operator: <strong>{provider.readinessAcknowledged ? 'ada' : 'belum ada — checkout baru tertutup'}</strong></span>
        </div>
        <p className="payment-provider__secrets"><ShieldCheck size={15} />Cloudflare Worker Secret: <code>GOOGLE_PLAY_SERVICE_ACCOUNT_JSON</code>. Variable wajib: <code>GOOGLE_PLAY_PACKAGE_NAME=id.bukutamu.app</code> dan <code>GOOGLE_PLAY_CONFIG_VERIFIED</code>.</p>
        <p className="payment-provider__secrets"><ShieldCheck size={15} />Isi <code>GOOGLE_PLAY_CONFIG_VERIFIED=verified</code> hanya setelah migration dan tes database lulus, akses Developer API serta pembelian internal-test diverifikasi, dan seluruh product/base plan/harga Play Console cocok dengan katalog. Pengaturan ini tidak mengubah produk atau base plan Play Console.</p>
        <div className="payment-provider__links">{googlePlayDocs.map((doc) => <a key={doc.url} href={doc.url} target="_blank" rel="noreferrer">{doc.label}<ExternalLink size={13} /></a>)}</div>
        <Button size="sm" variant={provider.enabled ? 'secondary' : 'primary'} icon={<Save size={15} />} loading={busy}
          disabled={busy || (!provider.enabled && (!provider.serverConfigured || !provider.checkoutImplemented))}
          onClick={() => void save(!provider.enabled)}>
          {provider.enabled ? 'Simpan & nonaktifkan' : 'Simpan & aktifkan Google Play'}
        </Button>
      </article>}
  </section>;
}
