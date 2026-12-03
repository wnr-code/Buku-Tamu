import { Capacitor } from '@capacitor/core';
import { AlertTriangle, Check, ExternalLink, Info, LoaderCircle, RefreshCw, ShieldCheck, Sparkles } from '../icons';
import { useCallback, useEffect, useState } from 'react';
import { Badge, Button } from './UI';
import { useApp } from '../context/AppContext';
import { canStartMidtransCheckout } from '../lib/payment-platform';
import {
  getGooglePlayPurchaseForOrder, getGooglePlayPurchases, isAndroidBillingPlatform,
  loadGooglePlayPlanProducts, purchaseGooglePlayPlan, type GooglePlayAvailableProduct,
} from '../lib/google-play-billing';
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
  googlePlayProductId: string | null;
  googlePlayBasePlanId: string | null;
}

interface BillingCatalog {
  products: BillingProduct[];
  providers: {
    midtrans: { enabled: boolean; configured: boolean; operational: boolean };
    googlePlay: { enabled: boolean; configured: boolean; verificationAvailable: boolean; rtdnConfigured: boolean; operational: boolean; alternativeBillingEnabled: false };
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
const ACTIVE_GOOGLE_PLAY_ACCOUNT_KEY = (userId: string) => `bukutamu.pending-google-play-account:${userId}`;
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
  const isAndroidApp = isAndroidBillingPlatform();
  const [catalog, setCatalog] = useState<BillingCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [catalogEndpointMissing, setCatalogEndpointMissing] = useState(false);
  const [googlePlayProducts, setGooglePlayProducts] = useState<Record<string, GooglePlayAvailableProduct | null>>({});
  const [googlePlayProductsLoading, setGooglePlayProductsLoading] = useState(false);
  const [googlePlayProductsError, setGooglePlayProductsError] = useState('');
  const [restoringGooglePlay, setRestoringGooglePlay] = useState(false);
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

  const finishOrderUpdate = useCallback(async (updatedOrder: BillingOrder, refreshEntitlement = true) => {
    setOrder(updatedOrder);
    const finalStatus = ['paid', 'failed', 'expired', 'refunded', 'revoked'].includes(updatedOrder.status);
    if (finalStatus && user) {
      safeRemove(ACTIVE_ORDER_KEY(user.id));
      safeRemove(ACTIVE_REDIRECT_KEY(user.id));
      safeRemove(ACTIVE_GOOGLE_PLAY_ACCOUNT_KEY(user.id));
      if (updatedOrder.productCode) safeRemove(CHECKOUT_KEY(user.id, updatedOrder.productCode));
      setRedirectUrl(null);
    }
    if (['paid', 'expired', 'refunded', 'revoked'].includes(updatedOrder.status) && refreshEntitlement) {
      await refreshData();
      await syncNow();
    }
  }, [refreshData, syncNow, user]);

  const recoverGooglePlayPurchase = useCallback(async (orderId: string, accountId: string): Promise<BillingOrder | null> => {
    if (!user || !isAndroidApp) return null;
    const purchase = await getGooglePlayPurchaseForOrder(accountId);
    if (!purchase?.purchaseToken) return null;
    const response = await workerApiFetch('/payments/google-play/verify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken: purchase.purchaseToken }),
    });
    if (response.status === 404 || response.status === 409) return null;
    if (!response.ok) throw await responseError(response, 'Pembelian Google Play belum dapat diverifikasi.');
    const result = await response.json() as { order?: BillingOrder };
    if (!result.order || result.order.id !== orderId || typeof result.order.status !== 'string') throw new Error('Status pesanan Google Play belum dapat diverifikasi.');
    return result.order;
  }, [isAndroidApp, user]);

  const checkOrder = useCallback(async (orderId: string, refreshEntitlement = true) => {
    if (!user || !ORDER_ID.test(orderId)) return;
    setChecking(true);
    setOrderError('');
    try {
      const accountId = safeGet(ACTIVE_GOOGLE_PLAY_ACCOUNT_KEY(user.id));
      if (isAndroidApp && safeGet(ACTIVE_ORDER_KEY(user.id)) === orderId && accountId && /^[0-9a-f]{32}$/.test(accountId)) {
        const recoveredOrder = await recoverGooglePlayPurchase(orderId, accountId);
        if (recoveredOrder) {
          await finishOrderUpdate(recoveredOrder, refreshEntitlement);
          return;
        }
      }
      const response = await workerApiFetch(`/payments/orders/${orderId}`, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw await responseError(response, 'Status pembayaran belum dapat diverifikasi.');
      const result = await response.json() as { order?: BillingOrder };
      if (!result.order || result.order.id !== orderId || typeof result.order.status !== 'string') throw new Error('Status pesanan belum dapat diverifikasi.');
      await finishOrderUpdate(result.order, refreshEntitlement);
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : 'Status pembayaran belum dapat diverifikasi.');
    } finally { setChecking(false); }
  }, [finishOrderUpdate, isAndroidApp, recoverGooglePlayPurchase, user]);

  useEffect(() => { void loadCatalog(); }, [loadCatalog]);

  useEffect(() => {
    if (!isAndroidApp || isDemo || !catalog?.providers.googlePlay.operational) {
      setGooglePlayProducts({});
      setGooglePlayProductsLoading(false);
      setGooglePlayProductsError('');
      return;
    }
    let cancelled = false;
    setGooglePlayProductsLoading(true);
    setGooglePlayProductsError('');
    void loadGooglePlayPlanProducts(catalog.products.filter((product) => product.productCode !== 'free'))
      .then((productsFromStore) => { if (!cancelled) setGooglePlayProducts(productsFromStore); })
      .catch((error: unknown) => {
        if (!cancelled) {
          setGooglePlayProducts({});
          setGooglePlayProductsError(error instanceof Error ? error.message : 'Ketersediaan Google Play belum dapat diperiksa.');
        }
      })
      .finally(() => { if (!cancelled) setGooglePlayProductsLoading(false); });
    return () => { cancelled = true; };
  }, [catalog, isAndroidApp, isDemo]);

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
    safeRemove(ACTIVE_GOOGLE_PLAY_ACCOUNT_KEY(user.id));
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
        await finishOrderUpdate(result.order);
      }
      if (!redirect && ['created', 'pending'].includes(result.order.status)) setOrderError('Sesi pembayaran belum tersedia. Coba kembali dari paket yang sama.');
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : 'Checkout belum dapat dimulai.');
    } finally { setCheckoutCode(null); }
  };

  const startGooglePlayCheckout = async (product: BillingProduct) => {
    if (!user || !isAndroidApp || isDemo || user.role !== 'owner' || user.accountStatus === 'suspended' || !isOnline
      || !product.androidAvailable || !googlePlayProducts[product.productCode]?.storeProduct) return;
    setCheckoutCode(product.productCode);
    setOrderError('');
    try {
      const keyName = CHECKOUT_KEY(user.id, product.productCode);
      let idempotencyKey = safeGet(keyName);
      if (!idempotencyKey || !ORDER_ID.test(idempotencyKey)) {
        idempotencyKey = crypto.randomUUID();
        safeSet(keyName, idempotencyKey);
      }
      const response = await workerApiFetch('/payments/google-play/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ productCode: product.productCode, idempotencyKey }),
      });
      if (!response.ok) throw await responseError(response, 'Pesanan Google Play belum dapat dibuat.');
      const result = await response.json() as { order?: BillingOrder; googlePlayAccountId?: string };
      if (!result.order || !ORDER_ID.test(result.order.id) || result.order.productCode !== product.productCode) throw new Error('Pesanan Google Play belum dapat diverifikasi.');
      setOrder(result.order);
      safeSet(ACTIVE_ORDER_KEY(user.id), result.order.id);
      safeRemove(ACTIVE_REDIRECT_KEY(user.id));
      setRedirectUrl(null);
      if (result.order.status !== 'created') {
        if (result.order.status === 'paid') await finishOrderUpdate(result.order);
        else setOrderError('Pesanan ini sudah diproses. Periksa status server sebelum memulai pembelian lain.');
        return;
      }
      if (typeof result.googlePlayAccountId !== 'string' || !/^[0-9a-f]{32}$/.test(result.googlePlayAccountId)) {
        throw new Error('ID akun Google Play belum dapat diverifikasi.');
      }
      safeSet(ACTIVE_GOOGLE_PLAY_ACCOUNT_KEY(user.id), result.googlePlayAccountId);
      const transaction = await purchaseGooglePlayPlan(product, result.googlePlayAccountId);
      if (!transaction.purchaseToken) throw new Error('Token pembelian Google Play tidak tersedia; status tetap menunggu verifikasi server.');
      const verified = await workerApiFetch('/payments/google-play/verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: result.order.id, purchaseToken: transaction.purchaseToken }),
      });
      if (!verified.ok) throw await responseError(verified, 'Pembelian belum diverifikasi oleh server.');
      const verifiedResult = await verified.json() as { order?: BillingOrder };
      if (!verifiedResult.order || verifiedResult.order.id !== result.order.id || typeof verifiedResult.order.status !== 'string') {
        throw new Error('Status pembelian Google Play belum dapat diverifikasi.');
      }
      await finishOrderUpdate(verifiedResult.order);
      if (verifiedResult.order.status !== 'paid') setOrderError('Pembelian diterima, tetapi lisensi belum aktif. Periksa kembali status server.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Checkout Google Play belum dapat dimulai.';
      setOrderError(/USER_CANCELED|cancelled|canceled/i.test(message)
        ? 'Pembelian dibatalkan di Google Play. Pesanan belum memberi kuota.'
        : message);
    } finally { setCheckoutCode(null); }
  };

  const restoreGooglePlayPurchases = async () => {
    if (!user || !isAndroidApp || isDemo || user.role !== 'owner' || user.accountStatus === 'suspended' || !isOnline) return;
    setRestoringGooglePlay(true);
    setOrderError('');
    try {
      const productIds = new Set((catalog?.products || [])
        .map((product) => product.googlePlayProductId)
        .filter((productId): productId is string => Boolean(productId)));
      const purchases = (await getGooglePlayPurchases()).filter((purchase) => productIds.has(purchase.productIdentifier));
      if (!purchases.length) {
        setOrderError('Google Play tidak menemukan pembelian prepaid aktif yang dapat dipulihkan.');
        return;
      }

      let bestOrder: BillingOrder | null = null;
      let reviewRequired = false;
      for (const purchase of purchases) {
        if (!purchase.purchaseToken) continue;
        const response = await workerApiFetch('/payments/google-play/verify', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ purchaseToken: purchase.purchaseToken }),
        });
        if (response.status === 404) continue;
        if (response.status === 409) { reviewRequired = true; continue; }
        if (!response.ok) throw await responseError(response, 'Pembelian Google Play belum dapat dipulihkan.');
        const result = await response.json() as { order?: BillingOrder; entitlementGranted?: boolean };
        if (!result.order || !ORDER_ID.test(result.order.id) || typeof result.order.status !== 'string') {
          throw new Error('Status pemulihan Google Play belum dapat diverifikasi.');
        }
        const nextExpires = Date.parse(result.order.licenseExpiresAt || '');
        const bestExpires = Date.parse(bestOrder?.licenseExpiresAt || '');
        if (!bestOrder || (result.order.status === 'paid' && bestOrder.status !== 'paid')
          || (result.order.status === bestOrder.status && Number.isFinite(nextExpires) && (!Number.isFinite(bestExpires) || nextExpires > bestExpires))) {
          bestOrder = result.order;
        }
      }

      if (!bestOrder) {
        setOrderError(reviewRequired
          ? 'Pembelian ditemukan tetapi tidak cocok dengan pesanan server. Status ditahan untuk pemeriksaan; kuota tidak diaktifkan.'
          : 'Tidak ada pembelian Google Play yang cocok dengan akun BukuTamu ini. Kuota hanya dapat dipulihkan setelah verifikasi server.');
        return;
      }
      await finishOrderUpdate(bestOrder);
      if (reviewRequired) setOrderError('Sebagian pembelian ditahan untuk pemeriksaan; hanya entitlement yang diverifikasi server yang berlaku.');
      else if (bestOrder.status !== 'paid') setOrderError('Pembelian ditemukan, tetapi server belum mengaktifkan kuota. Periksa kembali status pesanan.');
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : 'Pembelian Google Play belum dapat dipulihkan.');
    } finally { setRestoringGooglePlay(false); }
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
            const storeProduct = googlePlayProducts[product.productCode]?.storeProduct;
            const canStartWebCheckout = canStartMidtransCheckout(paymentSurface, product.webAvailable, isDemo);
            const canStartPlayCheckout = isAndroidApp && canBuy && isOnline && product.androidAvailable
              && Boolean(storeProduct) && !googlePlayProductsLoading;
            const canStartCheckout = isNativeApp ? canStartPlayCheckout : canStartWebCheckout;
            const amountLabel = isAndroidApp && storeProduct ? storeProduct.priceString : formatIdr(product.amountIdr);
            const checkoutLabel = !isNativeApp
              ? product.webAvailable ? 'Buat pesanan Midtrans' : 'Checkout belum tersedia'
              : !isAndroidApp ? 'Tersedia di Android saja'
                : !product.androidAvailable ? 'Google Play belum diaktifkan'
                  : googlePlayProductsLoading ? 'Memeriksa Google Play…'
                    : storeProduct ? 'Beli via Google Play' : 'Produk belum tersedia di Play';
            return <article className="payment-plan payment-plan--premium" data-product-code={product.productCode} key={product.productCode}>
              <div className="payment-plan__heading"><div><Badge tone={product.productCode === 'unlimited' ? 'gold' : 'green'}>{product.name}</Badge><p>{product.durationMonths ? `${product.durationMonths} bulan` : 'Durasi paket belum tersedia'}</p></div><strong>{amountLabel}</strong></div>
              <div className="payment-plan__quota"><Check size={15} />{formatGuests(product.guestLimit)}</div>
              <Button size="sm" variant="secondary" disabled={!canBuy || !canStartCheckout || checkoutCode !== null} loading={checkoutCode === product.productCode} onClick={() => void (isNativeApp ? startGooglePlayCheckout(product) : startCheckout(product))}>
                {checkoutLabel}
              </Button>
            </article>;
          })}
        </div>
        {!isNativeApp && !catalog.providers.midtrans.operational && <div className="payment-notice"><Info size={17} /><span>Midtrans belum diaktifkan untuk checkout. Tidak ada pembayaran yang dapat dimulai sampai konfigurasi server, webhook, dan verifikasi status siap.</span></div>}
        <div className="payment-provider-note payment-provider-note--muted">
          <Info size={18} /><div><strong>Android: Google Play prepaid</strong><p>{catalog.providers.googlePlay.operational
            ? isAndroidApp
              ? googlePlayProductsLoading ? 'Memeriksa ketersediaan tiap product ID, base plan, dan harga melalui Play Store…'
                : googlePlayProductsError ? `Google Play belum dapat diperiksa: ${googlePlayProductsError}`
                  : `Konfigurasi Developer API tersedia${catalog.providers.googlePlay.rtdnConfigured ? '; variabel RTDN lengkap (pengiriman Pub/Sub belum diuji)' : '; tanpa RTDN, deteksi refund/revoke dapat terlambat sampai token diverifikasi ulang'}. Status aktif, base plan, dan harga tetap diperiksa lagi saat produk dimuat dari Play Store di perangkat.`
              : 'Integrasi server tersedia, tetapi pembelian hanya ditawarkan dari aplikasi Android setelah Play Store mengembalikan produk dan harga yang cocok.'
            : !catalog.providers.googlePlay.verificationAvailable
              ? 'Service account Google Play Developer API atau nama paket belum lengkap; checkout, verifikasi, dan pemulihan tidak tersedia. RTDN tidak menggantikan verifikasi server. Produk/base plan Play Console tetap dikelola operator.'
              : !catalog.providers.googlePlay.configured
                ? 'Checkout baru dijeda karena pengakuan GOOGLE_PLAY_CONFIG_VERIFIED belum ada. Verifikasi Developer API dan pemulihan token pembelian tetap tersedia; RTDN opsional. Gunakan Pulihkan pembelian Google Play untuk meminta status terbaru.'
                : 'Provider checkout Google Play dinonaktifkan operator. Pembelian baru tertutup; verifikasi dan pemulihan transaksi yang sudah ada tetap tersedia.'}</p>
            {isAndroidApp && canBuy && catalog.providers.googlePlay.verificationAvailable && <div className="payment-order__actions">
              <Button size="sm" variant="secondary" icon={<RefreshCw size={15} />} loading={restoringGooglePlay}
                disabled={!isOnline || checkoutCode !== null || restoringGooglePlay} onClick={() => void restoreGooglePlayPurchases()}>
                Pulihkan / periksa pembelian Google Play
              </Button>
              <small>Riwayat Play hanya kandidat; server mencocokkan token dan akun sebelum lisensi berlaku. Tanpa RTDN, pemeriksaan ulang ini tidak menjamin deteksi jika Play tidak lagi menyediakan token.</small>
            </div>}
          </div>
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
