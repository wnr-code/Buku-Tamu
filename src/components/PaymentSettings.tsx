import { AlertTriangle, CheckCircle2, ExternalLink, Info, KeyRound, RefreshCw, Save, ShieldCheck } from '../icons';
import { useEffect, useState } from 'react';
import { Badge, Button, Field, Input } from './UI';
import { workerApiError, workerApiFetch } from '../lib/supabase';

type ProviderId = 'trakteer' | 'xendit' | 'midtrans' | 'google_play';
interface Provider {
  provider: ProviderId;
  enabled: boolean;
  public_config: { profileUrl?: string; note?: string };
  updated_at: string;
  serverConfigured: boolean;
  verificationAvailable: boolean;
  rtdnConfigured: boolean;
  readinessAcknowledged: boolean;
  checkoutImplemented: boolean;
  operational: boolean;
}
interface Receipt { provider: string; external_id: string; status: string; detail: string; received_at: string }
interface PaymentResponse { providers: Provider[]; receipts: Receipt[] }

const metadata: Record<ProviderId, { name: string; description: string; docs: Array<{ label: string; url: string }>; secrets: string }> = {
  trakteer: {
    name: 'Trakteer', description: 'Validasi dan deduplikasi receipt webhook. Belum memberi entitlement otomatis tanpa order yang cocok.',
    secrets: 'TRAKTEER_WEBHOOK_TOKEN',
    docs: [{ label: 'Panduan Webhook resmi', url: 'https://help.trakteer.id/help-center/articles/70/panduan-webhook' }],
  },
  xendit: {
    name: 'Xendit', description: 'Payment Session harus dibuat server-side dan status akhir diverifikasi melalui webhook. Checkout belum diaktifkan.',
    secrets: 'XENDIT_SECRET_KEY, XENDIT_WEBHOOK_TOKEN',
    docs: [{ label: 'Create Payment Session', url: 'https://docs.xendit.co/apidocs/create-session' }, { label: 'Migrasi Payment Session', url: 'https://docs.xendit.co/docs/migrate-to-payment-session' }],
  },
  midtrans: {
    name: 'Midtrans', description: 'Snap token hanya dibuat backend. Verifikasi notifikasi mengikuti konfigurasi Signature Secret Key akun.',
    secrets: 'MIDTRANS_SERVER_KEY, MIDTRANS_SIGNATURE_SECRET_KEY; optional rotation: MIDTRANS_SIGNATURE_PREVIOUS_SECRET_KEY',
    docs: [{ label: 'Panduan integrasi Snap', url: 'https://docs.midtrans.com/docs/snap-snap-integration-guide' }, { label: 'Access Keys resmi', url: 'https://docs.midtrans.com/docs/access-keys' }],
  },
  google_play: {
    name: 'Google Play Billing', description: 'Pembelian prepaid wajib diverifikasi server melalui Google Play Developer API. RTDN Pub/Sub hanyalah notifikasi opsional, bukan syarat checkout atau penerimaan pembayaran.',
    secrets: 'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON',
    docs: [
      { label: 'Google Play Billing', url: 'https://developer.android.com/google/play/billing' },
      { label: 'Subscriptions v2 API', url: 'https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.subscriptionsv2/get' },
      { label: 'Real-time developer notifications', url: 'https://developer.android.com/google/play/billing/rtdn-reference' },
      { label: 'Pub/Sub push authentication', url: 'https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions' },
    ],
  },
};

export default function PaymentSettings({ isDemo, onSaved }: { isDemo: boolean; onSaved: (message: string) => void }) {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [drafts, setDrafts] = useState<Record<string, { profileUrl: string; note: string }>>({});
  const [loading, setLoading] = useState(!isDemo);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    if (isDemo) { setLoading(false); return; }
    setLoading(true); setError('');
    try {
      const response = await workerApiFetch('/platform/payments');
      if (!response.ok) throw await workerApiError(response, 'Konfigurasi pembayaran belum dapat dimuat.');
      const data = await response.json() as PaymentResponse;
      setProviders(data.providers || []); setReceipts(data.receipts || []);
      setDrafts(Object.fromEntries((data.providers || []).map((provider) => [provider.provider, { profileUrl: provider.public_config?.profileUrl || '', note: provider.public_config?.note || '' }])));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Konfigurasi pembayaran belum dapat dimuat.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [isDemo]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (provider: Provider, enabled: boolean) => {
    setBusy(provider.provider); setError('');
    try {
      const response = await workerApiFetch('/platform/payments', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: provider.provider, enabled, publicConfig: drafts[provider.provider] || { profileUrl: '', note: '' } }),
      });
      if (!response.ok) throw await workerApiError(response, 'Konfigurasi tidak disimpan.');
      const data = await response.json() as PaymentResponse;
      setProviders(data.providers || []); setReceipts(data.receipts || []);
      onSaved(`${metadata[provider.provider].name} ${enabled ? 'diaktifkan' : 'dinonaktifkan'} setelah validasi Worker dan database.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Konfigurasi tidak disimpan.'); await load(); }
    finally { setBusy(''); }
  };

  return <section className="payment-settings" aria-label="Integrasi pembayaran">
    <div className="payment-settings__heading"><div><h3>Pembayaran & entitlement</h3><p>Secret tidak pernah dikirim ke browser, APK, atau tabel konfigurasi publik.</p></div><Button variant="ghost" size="sm" icon={<RefreshCw size={16} />} onClick={() => void load()} disabled={loading || isDemo}>Muat ulang</Button></div>
    {isDemo && <div className="admin-not-tested"><AlertTriangle size={20} /><div><strong>Pratinjau tidak menyimpan konfigurasi</strong><p>Masuk dengan Super Admin produksi untuk membaca status Worker yang sebenarnya.</p></div></div>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {loading ? <p>Memeriksa konfigurasi server…</p> : !isDemo && <div className="payment-provider-grid">{providers.map((provider) => {
      const info = metadata[provider.provider];
      const draft = drafts[provider.provider] || { profileUrl: '', note: '' };
      return <article className="payment-provider" key={provider.provider}>
        <header><div><h4>{info.name}</h4><p>{info.description}</p></div><Badge tone={provider.operational ? 'green' : 'neutral'}>{provider.operational ? provider.provider === 'trakteer' ? 'Webhook aktif' : 'Checkout aktif' : provider.enabled ? 'Tidak operasional' : 'Nonaktif'}</Badge></header>
        <div className="payment-provider__server">
          {(provider.provider === 'google_play' ? provider.verificationAvailable : provider.serverConfigured)
            ? <CheckCircle2 size={17} /> : <KeyRound size={17} />}
          <span>{provider.provider === 'google_play'
            ? <>Developer API + service-account: <strong>{provider.verificationAvailable ? 'terkonfigurasi (akses nyata belum diuji di sini)' : 'belum lengkap'}</strong></>
            : <>Konfigurasi Worker: <strong>{provider.serverConfigured ? 'lengkap' : 'belum lengkap'}</strong></>}</span>
        </div>
        {provider.provider === 'google_play' && <>
          <div className="payment-provider__server">
            {provider.rtdnConfigured ? <CheckCircle2 size={17} /> : <Info size={17} />}
            <span>RTDN Pub/Sub (opsional): <strong>{provider.rtdnConfigured ? 'variabel Worker lengkap; push belum diuji' : 'tidak dipakai — tidak menghalangi checkout'}</strong></span>
          </div>
          <div className="payment-provider__server">
            {provider.readinessAcknowledged ? <CheckCircle2 size={17} /> : <KeyRound size={17} />}
            <span>Pengakuan readiness operator: <strong>{provider.readinessAcknowledged ? 'ada' : 'belum ada — checkout baru tertutup'}</strong></span>
          </div>
        </>}
        {provider.provider === 'trakteer' && <div className="payment-provider__fields">
          <Field label="URL profil Trakteer (opsional)"><Input type="url" value={draft.profileUrl} placeholder="https://trakteer.id/nama-akun" onChange={(event) => setDrafts((current) => ({ ...current, trakteer: { ...draft, profileUrl: event.target.value } }))} /></Field>
          <Field label="Catatan internal tanpa data rahasia"><Input value={draft.note} maxLength={1000} onChange={(event) => setDrafts((current) => ({ ...current, trakteer: { ...draft, note: event.target.value } }))} /></Field>
        </div>}
        <p className="payment-provider__secrets"><ShieldCheck size={15} />{provider.provider === 'midtrans'
          ? <>Cloudflare Dashboard → Workers &amp; Pages → <code>buku-tamu</code> → Settings → Variables and Secrets → Add secret:</>
          : provider.provider === 'google_play'
            ? <>Cloudflare Worker Secret: <code>{info.secrets}</code>. Variable wajib: <code>GOOGLE_PLAY_PACKAGE_NAME</code> dan <code>GOOGLE_PLAY_CONFIG_VERIFIED</code>. Variable RTDN <code>GOOGLE_PLAY_RTDN_AUDIENCE</code> dan <code>GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL</code> bersifat opsional.</>
            : 'Simpan di Cloudflare Worker Secrets:'}{provider.provider !== 'google_play' && <> <code>{info.secrets}</code></>}</p>
        {provider.provider === 'midtrans' && <p className="payment-provider__secrets"><ShieldCheck size={15} />Tambahkan juga Variable <code>MIDTRANS_ENVIRONMENT=sandbox</code>. Isi <code>MIDTRANS_SIGNATURE_CONFIG_VERIFIED=verified</code> hanya setelah konfigurasi Signature Secret Key akun diperiksa.</p>}
        {provider.provider === 'google_play' && <>
          <p className="payment-provider__secrets"><ShieldCheck size={15} />Isi <code>GOOGLE_PLAY_CONFIG_VERIFIED=verified</code> hanya setelah migrasi database diterapkan dan diuji, akses service account ke Google Play Developer API serta pembelian internal-test diverifikasi, dan seluruh product/base plan serta harga Play Console aktif dan cocok dengan katalog. RTDN tidak termasuk syarat readiness. Hapus pengakuan ini jika konfigurasi penting berubah.</p>
          {!provider.rtdnConfigured && <p className="payment-provider__secrets"><AlertTriangle size={15} />Tanpa RTDN, Worker tidak menerima pemberitahuan refund/revoke otomatis. Status hanya diperbarui saat token pembelian kembali dikirim untuk verifikasi—misalnya melalui Pulihkan pembelian—sehingga pencabutan dini dapat terlambat; akses tetap dibatasi oleh masa berlaku lisensi yang tercatat.</p>}
        </>}
        <div className="payment-provider__links">{info.docs.map((doc) => <a key={doc.url} href={doc.url} target="_blank" rel="noreferrer">{doc.label}<ExternalLink size={13} /></a>)}</div>
        {provider.provider === 'trakteer' || provider.provider === 'midtrans' || provider.provider === 'google_play' ? <Button size="sm" variant={provider.enabled ? 'secondary' : 'primary'} icon={<Save size={15} />} loading={busy === provider.provider} disabled={!provider.enabled && (!provider.serverConfigured || (provider.provider !== 'trakteer' && !provider.checkoutImplemented))} onClick={() => void save(provider, !provider.enabled)}>{provider.enabled ? 'Simpan & nonaktifkan' : provider.provider === 'midtrans' ? 'Simpan & aktifkan Snap' : provider.provider === 'google_play' ? 'Simpan & aktifkan Google Play' : 'Simpan & aktifkan webhook'}</Button> : <Button size="sm" disabled title="Checkout dan verifikasi entitlement belum diimplementasikan">Checkout belum tersedia</Button>}
      </article>;
    })}</div>}
    {!isDemo && !loading && <div className="payment-receipts"><h4>Receipt webhook terbaru</h4><p>Payload mentah, nama pendukung, email, dan isi pesan tidak disimpan. Status ini bukan bukti langganan aktif.</p>{receipts.length ? <div className="table-scroll"><table><thead><tr><th>Waktu</th><th>Provider</th><th>ID transaksi</th><th>Status</th></tr></thead><tbody>{receipts.map((receipt) => <tr key={`${receipt.provider}-${receipt.external_id}`}><td>{new Date(receipt.received_at).toLocaleString('id-ID')}</td><td>{receipt.provider}</td><td><code>{receipt.external_id}</code></td><td>{receipt.status === 'review_required' ? 'Perlu pencocokan order' : receipt.status}</td></tr>)}</tbody></table></div> : <p className="muted">Belum ada receipt yang diterima.</p>}</div>}
  </section>;
}
