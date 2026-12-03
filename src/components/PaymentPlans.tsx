import { App } from '@capacitor/app';
import { AlertTriangle, Check, Info, LoaderCircle, RefreshCw, ShieldCheck, Sparkles } from '../icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button } from './UI';
import { useApp } from '../context/AppContext';
import {
  getGooglePlayPurchases, isAndroidBillingPlatform,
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
  androidAvailable: boolean;
  googlePlayProductId: string | null;
  googlePlayBasePlanId: string | null;
}

interface BillingCatalog {
  products: BillingProduct[];
  providers: {
    googlePlay: { enabled: boolean; configured: boolean; verificationAvailable: boolean; operational: boolean; alternativeBillingEnabled: false };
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

async function responseError(response: Response, fallback: string): Promise<Error & { status: number }> {
  const body = await response.json().catch(() => null) as { error?: string } | null;
  const error = new Error(typeof body?.error === 'string' ? body.error : fallback) as Error & { status: number };
  error.status = response.status;
  return error;
}

export function PaymentPlans() {
  const { user, isDemo, isOnline, entitlement, refreshData, syncNow } = useApp();
  const activeUserId = user?.id;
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
  const [orderError, setOrderError] = useState('');
  const [checking, setChecking] = useState(false);
  const [checkoutCode, setCheckoutCode] = useState<string | null>(null);
  const googlePlaySyncRef = useRef({ running: false, lastAttemptAt: 0, retryPending: false });

  const loadCatalog = useCallback(async () => {
    if (isDemo || !user || user.role !== 'owner') return;
    setCatalogLoading(true);
    setCatalogError('');
    setCatalogEndpointMissing(false);
    try {
      const response = await workerApiFetch('/payments/catalog', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw await responseError(response, 'Katalog paket belum dapat dimuat.');
      const value = await response.json() as BillingCatalog;
      if (!Array.isArray(value.products) || !value.providers?.googlePlay) throw new Error('Format katalog paket tidak valid.');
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
    setOrder((current) => current && ['created', 'pending'].includes(current.status) && current.id !== updatedOrder.id
      ? current : updatedOrder);
    const isCurrentOrder = Boolean(user && safeGet(ACTIVE_ORDER_KEY(user.id)) === updatedOrder.id);
    const finalStatus = ['paid', 'failed', 'expired', 'refunded', 'revoked'].includes(updatedOrder.status);
    if (finalStatus && user && isCurrentOrder) {
      safeRemove(ACTIVE_ORDER_KEY(user.id));
      if (updatedOrder.productCode) safeRemove(CHECKOUT_KEY(user.id, updatedOrder.productCode));
    }
    if (['paid', 'expired', 'refunded', 'revoked'].includes(updatedOrder.status) && refreshEntitlement) {
      await refreshData();
      await syncNow();
    }
  }, [refreshData, syncNow, user]);

  const checkOrder = useCallback(async (orderId: string, refreshEntitlement = true) => {
    if (!user || !ORDER_ID.test(orderId)) return;
    setChecking(true);
    setOrderError('');
    try {
      const response = await workerApiFetch(`/payments/orders/${orderId}`, { headers: { Accept: 'application/json' } });
      if (response.status === 404) {
        if (safeGet(ACTIVE_ORDER_KEY(user.id)) === orderId) safeRemove(ACTIVE_ORDER_KEY(user.id));
        setOrder((current) => current?.id === orderId ? null : current);
        setOrderError('Riwayat pesanan ini tidak dapat diperiksa melalui Google Play. Kuota tetap mengikuti entitlement server.');
        return;
      }
      if (!response.ok) throw await responseError(response, 'Status pembayaran belum dapat diverifikasi.');
      const result = await response.json() as { order?: BillingOrder };
      if (!result.order || result.order.id !== orderId || typeof result.order.status !== 'string') throw new Error('Status pesanan belum dapat diverifikasi.');
      await finishOrderUpdate(result.order, refreshEntitlement);
    } catch (error) {
      setOrderError(error instanceof Error ? error.message : 'Status pembayaran belum dapat diverifikasi.');
    } finally { setChecking(false); }
  }, [finishOrderUpdate, user]);

  useEffect(() => { void loadCatalog(); }, [loadCatalog]);

  useEffect(() => {
    if (!activeUserId) return;
    // Remove obsolete local checkout metadata without touching order history or entitlement.
    safeRemove(`bukutamu.pending-billing-redirect:${activeUserId}`);
    safeRemove(`bukutamu.pending-google-play-account:${activeUserId}`);
  }, [activeUserId]);

  useEffect(() => {
    const reloadCatalog = () => { if (navigator.onLine) void loadCatalog(); };
    window.addEventListener('online', reloadCatalog);
    return () => window.removeEventListener('online', reloadCatalog);
  }, [loadCatalog]);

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
    if (storedId && ORDER_ID.test(storedId)) {
      setOrder((current) => current?.id === storedId ? current : { id: storedId, status: 'pending' });
      void checkOrder(storedId);
    }
  }, [checkOrder, isDemo, user]);

  const startGooglePlayCheckout = async (product: BillingProduct) => {
    if (!user || !isAndroidApp || isDemo || user.role !== 'owner' || user.accountStatus === 'suspended' || !isOnline
      || !product.androidAvailable || !googlePlayProducts[product.productCode]?.storeProduct) return;
    let awaitingVerification = false;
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
      if (result.order.status !== 'created') {
        if (result.order.status === 'paid') await finishOrderUpdate(result.order);
        else setOrderError('Pesanan ini sudah diproses. Periksa status server sebelum memulai pembelian lain.');
        return;
      }
      if (typeof result.googlePlayAccountId !== 'string' || !/^[0-9a-f]{32}$/.test(result.googlePlayAccountId)) {
        throw new Error('ID akun Google Play belum dapat diverifikasi.');
      }
      const transaction = await purchaseGooglePlayPlan(product, result.googlePlayAccountId);
      awaitingVerification = true;
      if (!transaction.purchaseToken) throw new Error('Token pembelian Google Play tidak tersedia; status tetap menunggu verifikasi server.');
      const verified = await workerApiFetch('/payments/google-play/verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: result.order.id, purchaseToken: transaction.purchaseToken }),
      });
      if (!verified.ok) {
        const verificationError = await responseError(verified, 'Pembelian belum diverifikasi oleh server.');
        awaitingVerification = verified.status === 404 || verified.status === 429 || verified.status >= 500;
        throw verificationError;
      }
      const verifiedResult = await verified.json() as { order?: BillingOrder };
      if (!verifiedResult.order || verifiedResult.order.id !== result.order.id || typeof verifiedResult.order.status !== 'string') {
        throw new Error('Status pembelian Google Play belum dapat diverifikasi.');
      }
      awaitingVerification = false;
      await finishOrderUpdate(verifiedResult.order);
      if (verifiedResult.order.status !== 'paid') setOrderError('Pembelian diterima, tetapi lisensi belum aktif. Periksa kembali status server.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Checkout Google Play belum dapat dimulai.';
      if (awaitingVerification) googlePlaySyncRef.current.retryPending = true;
      setOrderError(/USER_CANCELED|cancelled|canceled/i.test(message)
        ? 'Pembelian dibatalkan di Google Play. Pesanan belum memberi kuota.'
        : awaitingVerification
          ? 'Verifikasi Google Play tertunda. Lisensi server yang sudah terverifikasi tidak diubah; coba lagi saat koneksi tersedia.'
          : message);
    } finally { setCheckoutCode(null); }
  };

  const restoreGooglePlayPurchases = useCallback(async (silent = false) => {
    if (!user || !isAndroidApp || isDemo || user.role !== 'owner' || user.accountStatus === 'suspended') return;
    if (!catalog?.providers.googlePlay.verificationAvailable) return;
    if (!navigator.onLine) {
      if (!silent) setOrderError('Anda sedang offline. Google Play akan diperiksa kembali saat koneksi pulih; akses yang sudah terverifikasi tidak diubah.');
      return;
    }
    if (googlePlaySyncRef.current.running) return;
    const now = Date.now();
    if (silent && !googlePlaySyncRef.current.retryPending && now - googlePlaySyncRef.current.lastAttemptAt < 60_000) return;
    let shouldRetry = false;
    googlePlaySyncRef.current.retryPending = false;
    googlePlaySyncRef.current.running = true;
    googlePlaySyncRef.current.lastAttemptAt = now;
    setRestoringGooglePlay(true);
    if (!silent) setOrderError('');
    try {
      const productIds = new Set((catalog.products || [])
        .map((product) => product.googlePlayProductId)
        .filter((productId): productId is string => Boolean(productId)));
      const purchases = (await getGooglePlayPurchases()).filter((purchase) => productIds.has(purchase.productIdentifier));
      if (!purchases.length) {
        if (!silent) setOrderError('Google Play tidak menemukan pembelian prepaid yang dapat diperiksa. Akses yang sudah terverifikasi tetap tidak berubah.');
        return;
      }

      let bestOrder: BillingOrder | null = null;
      let bestEntitlementGranted = false;
      let bestExpiry = Number.NEGATIVE_INFINITY;
      let reviewRequired = false;
      let pendingVerification = false;
      for (const purchase of purchases) {
        if (!purchase.purchaseToken) continue;
        let response: Response;
        try {
          response = await workerApiFetch('/payments/google-play/verify', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ purchaseToken: purchase.purchaseToken }),
          });
        } catch {
          pendingVerification = true;
          shouldRetry = true;
          continue;
        }
        if (response.status === 404) { pendingVerification = true; shouldRetry = true; continue; }
        if (response.status === 409) { reviewRequired = true; continue; }
        if (!response.ok) { pendingVerification = true; shouldRetry = true; continue; }
        const result = await response.json() as { order?: BillingOrder; entitlementGranted?: boolean };
        if (!result.order || !ORDER_ID.test(result.order.id) || typeof result.order.status !== 'string'
          || typeof result.entitlementGranted !== 'boolean') {
          pendingVerification = true;
          shouldRetry = true;
          continue;
        }
        const nextExpiry = Date.parse(result.order.licenseExpiresAt || '');
        const score = Number.isFinite(nextExpiry) ? nextExpiry : Number.NEGATIVE_INFINITY;
        if (!bestOrder || (result.entitlementGranted && !bestEntitlementGranted)
          || (result.entitlementGranted === bestEntitlementGranted && score > bestExpiry)) {
          bestOrder = result.order;
          bestEntitlementGranted = result.entitlementGranted;
          bestExpiry = score;
        }
      }

      if (bestOrder) {
        await finishOrderUpdate(bestOrder);
        if (pendingVerification) setOrderError('Sebagian pembelian masih menunggu verifikasi Google Play. Lisensi server yang telah diverifikasi tetap dipertahankan. Coba lagi saat koneksi tersedia.');
        else if (reviewRequired) setOrderError('Sebagian pembelian ditahan untuk pemeriksaan; hanya entitlement yang diverifikasi server yang berlaku.');
        else if (!bestEntitlementGranted || bestOrder.status !== 'paid') setOrderError('Pembelian telah diperiksa, tetapi server belum mengaktifkan lisensi. Periksa kembali status pesanan.');
        else setOrderError('');
        return;
      }
      if (reviewRequired) setOrderError('Pembelian ditemukan tetapi detailnya belum cocok dengan pesanan server. Status ditahan untuk pemeriksaan; kuota tidak diaktifkan.');
      else if (pendingVerification) setOrderError('Verifikasi Google Play tertunda. Lisensi server yang telah diverifikasi tidak diubah; coba lagi saat koneksi tersedia.');
      else if (!silent) setOrderError('Tidak ada pembelian Google Play yang cocok dengan akun BukuTamu ini. Kuota hanya dapat dipulihkan setelah verifikasi server.');
    } catch (error) {
      shouldRetry = true;
      setOrderError(error instanceof Error
        ? `Verifikasi Google Play tertunda. Lisensi server yang telah diverifikasi tidak diubah. ${error.message}`
        : 'Verifikasi Google Play tertunda. Lisensi server yang telah diverifikasi tidak diubah; coba kembali saat koneksi tersedia.');
    } finally {
      googlePlaySyncRef.current.retryPending = shouldRetry;
      googlePlaySyncRef.current.running = false;
      setRestoringGooglePlay(false);
    }
  }, [catalog, finishOrderUpdate, isAndroidApp, isDemo, user]);

  useEffect(() => {
    if (!isAndroidApp || isDemo || !user || user.role !== 'owner' || user.accountStatus === 'suspended'
      || !catalog?.providers.googlePlay.verificationAvailable) return;
    let disposed = false;
    let appStateListener: { remove: () => Promise<void> } | undefined;
    const synchronize = () => {
      if (!disposed && navigator.onLine) void restoreGooglePlayPurchases(true);
    };
    const onVisibility = () => { if (document.visibilityState === 'visible') synchronize(); };
    window.addEventListener('focus', synchronize);
    window.addEventListener('online', synchronize);
    document.addEventListener('visibilitychange', onVisibility);
    void App.addListener('appStateChange', ({ isActive }) => { if (isActive) synchronize(); })
      .then((listener) => {
        if (disposed) void listener.remove();
        else appStateListener = listener;
      })
      .catch(() => { /* Browser focus/visibility listeners remain available. */ });
    synchronize();
    return () => {
      disposed = true;
      window.removeEventListener('focus', synchronize);
      window.removeEventListener('online', synchronize);
      document.removeEventListener('visibilitychange', onVisibility);
      if (appStateListener) void appStateListener.remove();
    };
  }, [catalog?.providers.googlePlay.verificationAvailable, isAndroidApp, isDemo, restoreGooglePlayPurchases, user]);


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
        <div className="payment-provider-note">
          <ShieldCheck size={18} />
          <div><strong>Pembayaran hanya melalui Google Play</strong><p>{isAndroidApp
            ? 'Pembelian hanya dapat dimulai di aplikasi Android setelah produk, base plan, dan harga cocok dengan Play Store.'
            : 'Untuk membeli paket, buka aplikasi Android. Web/PWA tidak menyediakan checkout pembayaran.'}</p></div>
        </div>
        <div className="payment-plan-grid">
          {products.map((product) => {
            const storeProduct = googlePlayProducts[product.productCode]?.storeProduct;
            const canStartPlayCheckout = isAndroidApp && canBuy && isOnline && product.androidAvailable
              && Boolean(storeProduct) && !googlePlayProductsLoading;
            const amountLabel = isAndroidApp && storeProduct ? storeProduct.priceString : formatIdr(product.amountIdr);
            const checkoutLabel = !isAndroidApp ? 'Tersedia di aplikasi Android'
              : !product.androidAvailable ? 'Google Play belum diaktifkan'
                : googlePlayProductsLoading ? 'Memeriksa Google Play…'
                  : storeProduct ? 'Beli via Google Play' : 'Produk belum tersedia di Play';
            return <article className="payment-plan payment-plan--premium" data-product-code={product.productCode} key={product.productCode}>
              <div className="payment-plan__heading"><div><Badge tone={product.productCode === 'unlimited' ? 'gold' : 'green'}>{product.name}</Badge><p>{product.durationMonths ? `${product.durationMonths} bulan` : 'Durasi paket belum tersedia'}</p></div><strong>{amountLabel}</strong></div>
              <div className="payment-plan__quota"><Check size={15} />{formatGuests(product.guestLimit)}</div>
              <Button size="sm" variant="secondary" disabled={!canStartPlayCheckout || checkoutCode !== null} loading={checkoutCode === product.productCode} onClick={() => void startGooglePlayCheckout(product)}>
                {checkoutLabel}
              </Button>
            </article>;
          })}
        </div>
        <div className="payment-provider-note payment-provider-note--muted">
          <Info size={18} /><div><strong>Android: Google Play prepaid</strong><p>{catalog.providers.googlePlay.operational
            ? isAndroidApp
              ? googlePlayProductsLoading ? 'Memeriksa ketersediaan tiap product ID, base plan, dan harga melalui Play Store…'
                : googlePlayProductsError ? `Google Play belum dapat diperiksa: ${googlePlayProductsError}`
                  : 'Developer API siap. Produk, base plan, dan harga diperiksa Play Store; pembelian dan pemulihan tetap diverifikasi backend.'
              : 'Integrasi server tersedia, tetapi pembelian hanya ditawarkan dari aplikasi Android setelah Play Store mengembalikan produk dan harga yang cocok.'
            : !catalog.providers.googlePlay.verificationAvailable
              ? 'Service account Google Play Developer API atau nama paket belum lengkap; checkout, verifikasi, dan pemulihan tidak tersedia. Produk/base plan Play Console tetap dikelola operator.'
              : !catalog.providers.googlePlay.configured
                ? 'Checkout baru dijeda karena pengakuan GOOGLE_PLAY_CONFIG_VERIFIED belum ada. Verifikasi Developer API dan pemulihan tetap tersedia. Gunakan Pulihkan pembelian Google Play untuk meminta status terbaru.'
                : 'Provider checkout Google Play dinonaktifkan operator. Pembelian baru tertutup; verifikasi dan pemulihan transaksi yang sudah ada tetap tersedia.'}</p>
            {isAndroidApp && canBuy && catalog.providers.googlePlay.verificationAvailable && <div className="payment-order__actions">
              <Button size="sm" variant="secondary" icon={<RefreshCw size={15} />} loading={restoringGooglePlay}
                disabled={!isOnline || checkoutCode !== null || restoringGooglePlay} onClick={() => void restoreGooglePlayPurchases()}>
                Pulihkan / periksa pembelian Google Play
              </Button>
              <small>Riwayat Play hanya kandidat; backend mencocokkan token, akun, produk, dan base plan sebelum lisensi berlaku. Jika pemeriksaan tertunda, lisensi terverifikasi sebelumnya tidak dihapus.</small>
            </div>}
          </div>
        </div>
      </>}
    </>}

    {order && <div className="payment-order">
      <div><strong>{order.productName || order.productCode || 'Pesanan Google Play'}</strong><Badge tone={order.status === 'paid' ? 'green' : order.status === 'failed' || order.status === 'expired' || order.status === 'refunded' || order.status === 'revoked' ? 'red' : 'gold'} dot>{statusLabel(order.status)}</Badge></div>
      <p>{order.status === 'paid' ? 'Server telah memverifikasi pembelian Google Play dan lisensi kuota tamu.' : 'Hanya status yang diverifikasi server dapat mengaktifkan kuota.'}</p>
      <div className="payment-order__actions">
        <Button size="sm" variant="secondary" loading={checking} onClick={() => void checkOrder(order.id)}>Periksa status di server</Button>
      </div>
      {orderError && <p className="payment-order__error" role="status">{orderError}</p>}
      {order.licenseExpiresAt && order.status === 'paid' && <small>Lisensi berlaku sampai {new Date(order.licenseExpiresAt).toLocaleDateString('id-ID')}.</small>}
    </div>}
    {!order && orderError && <div className="payment-notice payment-notice--error"><AlertTriangle size={17} /><span>{orderError}</span></div>}
    <p className="payment-security-note"><Info size={14} />Status Google Play dari perangkat tidak memberikan lisensi. Perubahan kuota hanya berlaku setelah verifikasi backend.</p>
  </section>;
}
