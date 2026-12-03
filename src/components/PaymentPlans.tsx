import { Capacitor } from '@capacitor/core';
import { AlertTriangle, Check, ExternalLink, Info, LoaderCircle, ShieldCheck, Sparkles } from '../icons';
import { useCallback, useEffect, useState } from 'react';
import { Badge, Button } from './UI';
import { useApp } from '../context/AppContext';
import { canStartMidtransCheckout } from '../lib/payment-platform';
import { workerApiFetch } from '../lib/supabase';

interface BillingProduct {
  productCode: 'free' | 'starter' | 'basic' | 'standard' | 'plus' | 'pro' | 'unlimited';
  name: string;
  amountIdr: number;
  currency: 'IDR';
  guestLimit: number | null;
  durationMonths: number | null;
  webAvailable: boolean;
  androidAvailable: boolean;
}

interface BillingCatalog {
  products: BillingProduct[];
  providers: {
    midtrans: { enabled: boolean; configured: boolean; operational: boolean };
    googlePlay: { enabled: boolean; configured: boolean; operational: boolean; alternativeBillingEnabled: false };
  };
}

interface BillingOrder {
  id: string;
  productCode?: string;
  productName?: string;
  amountIdr?: number;
  status: string;
  licenseExpiresAt?: string | null;
}

const ACTIVE_ORDER_KEY = (userId: string) => `bukutamu.pending-billing-order:${userId}`;
const ACTIVE_REDIRECT_KEY = (userId: string) => `bukutamu.pending-billing-redirect:${userId}`;
const CHECKOUT_KEY = (userId: string, productCode: string) => `bukutamu.checkout-key:${userId}:${productCode}`;
const ORDER_ID = /^[0-9a-f-]{36}$/i;

function safeGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function safeSet(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* Payment status remains available for the current screen. */ }
}

function safeRemove(key: string): void {
  try { localStorage.removeItem(key); } catch { /* Non-authoritative local metadata only. */ }
}

function formatIdr(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) return 'Harga belum tersedia';
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value);
}

function formatGuests(value: number | null): string {
  return value === null ? 'Tamu tanpa batas selama lisensi aktif' : `${new Intl.NumberFormat('id-ID').format(value)} tamu`;
}

function statusLabel(status: string): string {
  return ({
    created: 'Pesanan dibuat', pending: 'Menunggu pembayaran', paid: 'Pembayaran terverifikasi',
    failed: 'Pembayaran gagal', expired: 'Pesanan kedaluwarsa', refunded: 'Dana dikembalikan',
    revoked: 'Lisensi dicabut', review_required: 'Menunggu pemeriksaan',
  } as Record<string, string>)[status] || 'Status belum diketahui';
}

function safeMidtransRedirect(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (!['https://app.midtrans.com', 'https://app.sandbox.midtrans.com'].includes(url.origin)
      || !url.pathname.startsWith('/snap/v2/vtweb/')) return null;
    return url.toString();
  } catch { return null; }
}

async function responseError(response: Response, fallback: string): Promise<Error & { status: number }> {
  const body = await response.json().catch(() => null) as { error?: string } | null;
  const error = new Error(typeof body?.error === 'string' ? body.error : fallback) as Error & { status: number };
  error.status = response.status;
  return error;
}

export function PaymentPlans() {
  const { user, isDemo, isOnline, entitlement, refreshData, syncNow } = useApp();
  const paymentSurface = Capacitor.isNativePlatform() ? 'native' : 'web';
  const isNativeApp = paymentSurface === 'native';
  const [catalog, setCatalog] = useState<BillingCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [catalogEndpointMissing, setCatalogEndpointMissing] = useState(false);
  const [order, setOrder] = useState<BillingOrder | null>(null);
  const [redirectUrl, setRedirectUrl] = useState<string | null>(null);
  const [orderError, setOrderError] = useState('');
  const [checking, setChecking] = useState(false);
  const [checkoutCode, setCheckoutCode] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    if (isDemo || !user || user.role !== 'owner') return;
    setCatalogLoading(true);
    setCatalogError('');
    setCatalogEndpointMissing(false);
    try {
      const response = await workerApiFetch('/payments/catalog', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw await responseError(response, 'Katalog paket belum dapat dimuat.');
      const value = await response.json() as BillingCatalog;
      if (!Array.isArray(value.products) || !value.providers?.midtrans || !value.providers?.googlePlay) throw new Error('Format katalog paket tidak valid.');
      setCatalog(value);
    } catch (error) {
      const endpointMissing = typeof error === 'object' && error !== null && 'status' in error && error.status === 404;
      setCatalogEndpointMissing(endpointMissing);
      setCatalogError(endpointMissing
        ? 'API katalog paket (/api/payments/catalog) belum tersedia pada server yang terhubung. Ringkasan kuota di atas berasal dari entitlement akun; katalog dan transaksi tetap tidak tersedia sampai route Worker diperbarui.'
        : error instanceof Error ? error.message : 'Katalog paket belum dapat dimuat.');
    } finally { setCatalogLoading(false); }
  }, [isDemo, user]);

  const checkOrder = useCallback(async (orderId: string, refreshEntitlement = true) => {
    if (!user || !ORDER_ID.test(orderId)) return;
    setChecking(true);
    setOrderError('');
    try {
      const response = await workerApiFetch(`/payments/orders/${orderId}`, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw await responseError(response, 'Status pembayaran belum dapat diverifikasi.');
      const result = await response.json() as { order?: BillingOrder };
      if (!result.order || result.order.id !== orderId || typeof result.order.status !== 'string') throw new Error('Status pesanan belum dapat diverifikasi.');
      setOrder(result.order);
      const finalStatus = ['paid', 'failed', 'expired', 'refunded', 'revoked'].includes(result.order.status);
      if (finalStatus) {
        safeRemove(ACTIVE_ORDER_KEY(user.id));
        safeRemove(ACTIVE_REDIRECT_KEY(user.id));
        if (result.order.productCode) safeRemove(CHECKOUT_KEY(user.id, result.order.productCode));
        setRedirectUrl(null);
      }
      if (result.order.status === 'paid' && refreshEntitlement) {
        await refreshData();
        await syncNow();
      }
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : 'Status pembayaran belum dapat diverifikasi.');
    } finally { setChecking(false); }
  }, [refreshData, syncNow, user]);

  useEffect(() => { void loadCatalog(); }, [loadCatalog]);

  useEffect(() => {
    if (isDemo || !user || user.role !== 'owner') return;
    const storedId = safeGet(ACTIVE_ORDER_KEY(user.id));
    const storedRedirect = safeMidtransRedirect(safeGet(ACTIVE_REDIRECT_KEY(user.id)));
    setRedirectUrl(storedRedirect);
    if (storedId && ORDER_ID.test(storedId)) {
      setOrder((current) => current?.id === storedId ? current : { id: storedId, status: 'pending' });
      void checkOrder(storedId);
    }
  }, [checkOrder, isDemo, user]);

  const startCheckout = async (product: BillingProduct) => {
    if (!user || !canStartMidtransCheckout(paymentSurface, product.webAvailable, isDemo)) return;
    setCheckoutCode(product.productCode);
    setOrderError('');
    try {
      const keyName = CHECKOUT_KEY(user.id, product.productCode);
      let idempotencyKey = safeGet(keyName);
      if (!idempotencyKey || !ORDER_ID.test(idempotencyKey)) {
        idempotencyKey = crypto.randomUUID();
        safeSet(keyName, idempotencyKey);
      }
      const response = await workerApiFetch('/payments/midtrans/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ productCode: product.productCode, idempotencyKey }),
      });
      if (!response.ok) throw await responseError(response, 'Pesanan belum dapat dibuat.');
      const result = await response.json() as { order?: BillingOrder; redirectUrl?: string };
      if (!result.order || !ORDER_ID.test(result.order.id) || result.order.productCode !== product.productCode) throw new Error('Pesanan belum dapat diverifikasi.');
      setOrder(result.order);
      safeSet(ACTIVE_ORDER_KEY(user.id), result.order.id);
      const redirect = safeMidtransRedirect(result.redirectUrl);
      setRedirectUrl(redirect);
      if (redirect) safeSet(ACTIVE_REDIRECT_KEY(user.id), redirect);
      else safeRemove(ACTIVE_REDIRECT_KEY(user.id));
      if (result.order.status === 'paid') {
        safeRemove(keyName);
        safeRemove(ACTIVE_ORDER_KEY(user.id));
        safeRemove(ACTIVE_REDIRECT_KEY(user.id));
        await refreshData();
        await syncNow();
      }
      if (!redirect && ['created', 'pending'].includes(result.order.status)) setOrderError('Sesi pembayaran belum tersedia. Coba kembali dari paket yang sama.');
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : 'Checkout belum dapat dimulai.');
    } finally { setCheckoutCode(null); }
  };

  const canBuy = Boolean(user && user.role === 'owner' && user.accountStatus !== 'suspended' && !isDemo);
  const canViewAccountQuota = Boolean(user && user.role === 'owner');
  const products = catalog?.products.filter((product) => product.productCode !== 'free') || [];
  const quotaSummary = entitlement.guestQuotaUnlimited
    ? `${new Intl.NumberFormat('id-ID').format(entitlement.guestUsage)} tamu digunakan · tanpa batas selama lisensi aktif`
    : `${new Intl.NumberFormat('id-ID').format(entitlement.guestUsage)} / ${new Intl.NumberFormat('id-ID').format(entitlement.guestLimit ?? 50)} tamu digunakan`;
  const verifiedAt = Date.parse(entitlement.verifiedAt);
  const verifiedAtLabel = Number.isFinite(verifiedAt) && verifiedAt > 0
    ? new Date(verifiedAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : 'waktu tidak tersedia';
  const entitlementStatus = isDemo
    ? 'Pratinjau lokal · server tidak dihubungi'
    : entitlement.source === 'server'
      ? `${isOnline ? 'Online' : 'Offline'} · ${isOnline ? 'diverifikasi' : 'terakhir diverifikasi'} ${verifiedAtLabel}`
      : entitlement.source === 'cache'
        ? `${isOnline ? 'Online · data cache' : 'Offline · cache'} · ${verifiedAtLabel}`
        : 'Status verifikasi belum tersedia';

  return <section className="panel settings-section payment-section">
    <header><div><h3>Paket kuota tamu</h3><p>Lisensi akun dibagikan ke semua acara. Kuota menghitung total orang pada catatan tamu; katalog pembelian dimuat terpisah melalui API.</p></div><div className="payment-entitlement-status"><Badge tone={entitlement.source === 'server' ? 'green' : 'neutral'} dot>{isDemo ? 'Data demo' : entitlement.source === 'server' ? 'Kuota server' : 'Kuota cache'}</Badge><small>{entitlementStatus}</small></div></header>
    {canViewAccountQuota ? <div className="payment-current-quota"><span><Sparkles size={17} />{quotaSummary}</span>{entitlement.guestReserved > 0 && <small>{new Intl.NumberFormat('id-ID').format(entitlement.guestReserved)} tamu dialokasikan untuk sinkronisasi perangkat.</small>}{entitlement.guestQuotaExpiresAt && <small>Paket aktif hingga {new Date(entitlement.guestQuotaExpiresAt).toLocaleDateString('id-ID')}.</small>}</div> : <div className="payment-current-quota"><span><Info size={17} />Kuota tamu mengikuti pemilik akun masing-masing acara.</span><small>Hubungi pemilik acara jika sinkronisasi tertahan karena kuota.</small></div>}

    {isDemo && <div className="payment-notice"><Info size={17} /><span>Mode pratinjau tidak membuat pesanan atau mengubah kuota production.</span></div>}
    {!isDemo && !canBuy && <div className="payment-notice"><Info size={17} /><span>Pembelian tersedia untuk pemilik akun. Petugas dapat terus mencatat tamu sesuai akses acara.</span></div>}
    {canBuy && <>
      <div className="payment-catalog-heading"><div><h4>Katalog paket</h4><p>Daftar produk dan ketersediaan checkout berasal dari Worker API.</p></div></div>
      {catalogLoading && <div className="payment-loading"><LoaderCircle className="spin" size={18} />Memuat katalog dari API…</div>}
      {catalogError && <div className="payment-notice payment-notice--error" role="status"><AlertTriangle size={17} /><span>{catalogError}</span>{!catalogEndpointMissing && <Button size="sm" variant="secondary" onClick={() => void loadCatalog()}>Coba lagi</Button>}</div>}
      {!catalogLoading && !catalogError && catalog && <>
        {!isNativeApp && <div className="payment-provider-note">
          <ShieldCheck size={18} />
          <div><strong>Web/PWA: Midtrans Snap</strong><p>{catalog.providers.midtrans.operational ? 'Pembayaran diverifikasi oleh server; status browser tidak menjadi bukti pembayaran.' : 'Checkout belum aktif. Menunggu konfigurasi server dan pemeriksaan keamanan provider.'}</p></div>
        </div>}
        <div className="payment-plan-grid">
          {products.map((product) => {
            const canStartCheckout = canStartMidtransCheckout(paymentSurface, product.webAvailable, isDemo);
            return <article className="payment-plan payment-plan--premium" data-product-code={product.productCode} key={product.productCode}>
              <div className="payment-plan__heading"><div><Badge tone={product.productCode === 'unlimited' ? 'gold' : 'green'}>{product.name}</Badge><p>{product.durationMonths ? `${product.durationMonths} bulan` : 'Durasi paket belum tersedia'}</p></div><strong>{formatIdr(product.amountIdr)}</strong></div>
              <div className="payment-plan__quota"><Check size={15} />{formatGuests(product.guestLimit)}</div>
              <Button size="sm" variant="secondary" disabled={!canBuy || !canStartCheckout || checkoutCode !== null} loading={checkoutCode === product.productCode} onClick={() => void startCheckout(product)}>
                {isNativeApp ? 'Google Play belum tersedia' : product.webAvailable ? 'Buat pesanan Midtrans' : 'Checkout belum tersedia'}
              </Button>
            </article>;
          })}
        </div>
        {!isNativeApp && !catalog.providers.midtrans.operational && <div className="payment-notice"><Info size={17} /><span>Midtrans belum diaktifkan untuk checkout. Tidak ada pembayaran yang dapat dimulai sampai konfigurasi server, webhook, dan verifikasi status siap.</span></div>}
        <div className="payment-provider-note payment-provider-note--muted">
          <Info size={18} /><div><strong>Android: Google Play prepaid</strong><p>{catalog.providers.googlePlay.operational ? 'Pembelian memakai Google Play Billing.' : 'Belum tersedia: perlu pembuatan dan aktivasi produk di Play Console, integrasi Google Play Billing, serta verifikasi pembelian di server. Alternative billing tetap nonaktif.'}</p></div>
        </div>
      </>}
    </>}

    {order && <div className="payment-order">
      <div><strong>{order.productName || order.productCode || 'Pesanan pembayaran'}</strong><Badge tone={order.status === 'paid' ? 'green' : order.status === 'failed' || order.status === 'expired' || order.status === 'refunded' || order.status === 'revoked' ? 'red' : 'gold'} dot>{statusLabel(order.status)}</Badge></div>
      <p>{order.status === 'paid' ? 'Server telah memverifikasi pembayaran dan lisensi kuota tamu.' : 'Hanya status yang diverifikasi oleh server yang dapat mengaktifkan kuota.'}</p>
      <div className="payment-order__actions">
        {!isNativeApp && redirectUrl && ['created', 'pending'].includes(order.status) && <a className="button button--primary button--sm" href={redirectUrl} target="_blank" rel="noopener noreferrer">Lanjutkan ke Midtrans <ExternalLink size={15} /></a>}
        <Button size="sm" variant="secondary" loading={checking} onClick={() => void checkOrder(order.id)}>Periksa status di server</Button>
      </div>
      {orderError && <p className="payment-order__error" role="status">{orderError}</p>}
      {order.licenseExpiresAt && order.status === 'paid' && <small>Lisensi berlaku sampai {new Date(order.licenseExpiresAt).toLocaleDateString('id-ID')}.</small>}
    </div>}
    {!order && orderError && <div className="payment-notice payment-notice--error"><AlertTriangle size={17} /><span>{orderError}</span></div>}
    <p className="payment-security-note"><Info size={14} />Pembayaran tertunda, redirect, dan callback browser tidak memberikan lisensi. Perubahan kuota hanya berlaku setelah verifikasi backend.</p>
  </section>;
}
