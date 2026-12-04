import { App } from '@capacitor/app';
import { AlertTriangle, Check, Info, LoaderCircle, RefreshCw, ShieldCheck, Sparkles } from '../icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button } from './UI';
import { useApp } from '../context/AppContext';
import { getGooglePlayPurchases, isAndroidBillingPlatform, loadGooglePlayPlanProducts, purchaseGooglePlayPlan, type GooglePlayAvailableProduct, getFreshGooglePlayPlan } from '../lib/google-play-billing';
import { workerApiFetch } from '../lib/supabase';
import { runExclusively, TimeoutError, withTimeout } from '../lib/with-timeout';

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
  providerStatus?: string | null;
  entitlementGranted?: boolean;
}

interface GooglePlayVerificationResponse {
  order?: BillingOrder;
  entitlementGranted?: boolean;
  testPurchase?: boolean;
  error?: string;
  code?: string;
}

const ACTIVE_ORDER_KEY = (userId: string) => `bukutamu.pending-billing-order:${userId}`;
const PLAY_PRODUCT_MISSING = /belum tersedia di Google Play|tidak ditemukan|not found|product.*unavailable|item.*unavailable/i;
const PLAY_PRODUCT_HINT = 'Periksa: aplikasi dipasang dari Google Play (track internal testing) dengan akun tester yang terdaftar; produk dan base plan berstatus Active di Play Console; harga IDR sama dengan katalog. APK debug dari GitHub tidak dapat membeli.';
const CHECKOUT_KEY = (userId: string, productCode: string) => `bukutamu.checkout-key:${userId}:${productCode}`;
const ORDER_ID = /^[0-9a-f-]{36}$/i;
const GOOGLE_PLAY_RESTORE_TIMEOUT_MS = 20_000;
const GOOGLE_PLAY_RESTORE_TOTAL_TIMEOUT_MS = 60_000;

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
    checking: 'Memeriksa status server', not_found: 'Belum ditemukan di server', unknown: 'Status belum diketahui',
    created: 'Pesanan dibuat · belum aktif', pending: 'Menunggu konfirmasi Google Play', paid: 'Pembayaran terverifikasi',
    failed: 'Pembayaran gagal', expired: 'Pesanan kedaluwarsa', refunded: 'Dana dikembalikan',
    revoked: 'Lisensi dicabut', review_required: 'Ditahan untuk pemeriksaan',
  } as Record<string, string>)[status] || 'Status belum diketahui';
}

async function responseError(response: Response, fallback: string): Promise<Error & { status: number; code?: string; testPurchase?: boolean }> {
  const body = await response.json().catch(() => null) as { error?: string; code?: string; testPurchase?: boolean } | null;
  const error = new Error(typeof body?.error === 'string' ? body.error : fallback) as Error & { status: number; code?: string; testPurchase?: boolean };
  error.status = response.status;
  if (typeof body?.code === 'string') error.code = body.code;
  if (typeof body?.testPurchase === 'boolean') error.testPurchase = body.testPurchase;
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
  const [openPlanDetail, setOpenPlanDetail] = useState<string | null>(null);
  const [showOtherPlans, setShowOtherPlans] = useState(false);
  const [showRecoveryGuide, setShowRecoveryGuide] = useState(false);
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

  const finishOrderUpdate = useCallback((updatedOrder: BillingOrder, entitlementConfirmed = true) => {
    setOrder((current) => current && ['created', 'pending'].includes(current.status) && current.id !== updatedOrder.id
      ? current : updatedOrder);
    const isCurrentOrder = Boolean(user && safeGet(ACTIVE_ORDER_KEY(user.id)) === updatedOrder.id);
    const resolvedStatus = ['failed', 'expired', 'refunded', 'revoked'].includes(updatedOrder.status)
      || (updatedOrder.status === 'paid' && entitlementConfirmed);
    if (resolvedStatus && user && isCurrentOrder) {
      safeRemove(ACTIVE_ORDER_KEY(user.id));
      if (updatedOrder.productCode) safeRemove(CHECKOUT_KEY(user.id, updatedOrder.productCode));
    }
  }, [user]);

  const checkOrder = useCallback(async (orderId: string, refreshEntitlement = true): Promise<BillingOrder | null> => {
    if (!user || !ORDER_ID.test(orderId)) return null;
    setChecking(true);
    setOrderError('');
    try {
      const reply = await withTimeout(async (signal: AbortSignal) => {
        const response = await workerApiFetch(`/payments/orders/${orderId}`, {
          headers: { Accept: 'application/json' }, signal,
        });
        const body = await response.json().catch(() => null) as { order?: BillingOrder; error?: string; code?: string } | null;
        return { response, body };
      }, GOOGLE_PLAY_RESTORE_TIMEOUT_MS, 'Worker belum merespons dalam 20 detik. Status pesanan belum diketahui; coba lagi.');
      const { response, body } = reply;
      if (response.status === 404) {
        setOrder((current) => current?.id === orderId
          ? { ...current, status: 'not_found' }
          : current || { id: orderId, status: 'not_found' });
        setOrderError('Worker merespons HTTP 404 dan tidak menemukan pesanan ini. Ini bukan timeout. Status server tetap belum terselesaikan; periksa riwayat Google Play dan jangan membeli ulang sebelum pesanan ditinjau.');
        return { id: orderId, status: 'not_found' };
      }
      if (!response.ok) {
        const statusError = new Error(body?.error || 'Status pembayaran belum dapat diverifikasi.') as Error & { status: number; code?: string };
        statusError.status = response.status;
        if (typeof body?.code === 'string') statusError.code = body.code;
        throw statusError;
      }
      if (!body?.order || body.order.id !== orderId || typeof body.order.status !== 'string') {
        throw new Error('Worker merespons, tetapi format status pesanan belum dapat dipastikan.');
      }
      finishOrderUpdate(body.order, body.order.entitlementGranted !== false);

      let entitlementRefreshMessage = '';
      if (refreshEntitlement && ['paid', 'expired', 'refunded', 'revoked'].includes(body.order.status)) {
        try {
          await withTimeout(async () => {
            await refreshData();
            await syncNow();
          }, GOOGLE_PLAY_RESTORE_TIMEOUT_MS, 'Penyegaran kuota perangkat belum selesai dalam 20 detik.');
        } catch (error) {
          entitlementRefreshMessage = error instanceof Error
            ? `Status pesanan sudah diterima dari server, tetapi kuota di perangkat belum diperbarui. ${error.message}`
            : 'Status pesanan sudah diterima dari server, tetapi kuota di perangkat belum diperbarui. Buka kembali halaman ini.';
        }
      }

      let statusMessage = '';
      if (body.order.providerStatus === 'EXPIRY_MISMATCH') {
        statusMessage = 'Backend menahan transaksi karena masa berlaku dari Google Play tidak cocok dengan durasi paket. Paket belum aktif; catat ID pesanan dan hubungi dukungan. Pembelian tes tidak melewati aturan durasi produksi.';
      } else if (body.order.status === 'created' || body.order.status === 'pending') {
        statusMessage = `Server masih mencatat “${statusLabel(body.order.status)}”; paket belum aktif. Pulihkan pembelian Google Play, lalu periksa status server lagi. Jangan membeli ulang dulu.`;
      } else if (body.order.status === 'review_required') {
        statusMessage = `Server menahan transaksi untuk pemeriksaan${body.order.providerStatus ? ` (${body.order.providerStatus})` : ''}. Paket belum aktif. Catat ID pesanan dan hubungi dukungan; jangan mengirim token pembelian.`;
      } else if (body.order.status === 'failed') {
        statusMessage = `Server mencatat “${statusLabel(body.order.status)}”; paket belum aktif. Periksa histori Play. Jika ada tagihan, catat ID pesanan dan hubungi dukungan sebelum mencoba membeli lagi.`;
      } else if (body.order.status === 'expired' || body.order.status === 'refunded' || body.order.status === 'revoked') {
        statusMessage = `Server mencatat “${statusLabel(body.order.status)}”; entitlement paket ini tidak aktif${body.order.providerStatus ? ` (${body.order.providerStatus})` : ''}.`;
      } else if (body.order.status === 'paid' && body.order.entitlementGranted === false) {
        statusMessage = 'Server mencatat pembayaran, tetapi belum mengonfirmasi entitlement aktif. Jangan membeli ulang; pulihkan pembelian dan periksa status kembali.';
      } else if (body.order.status !== 'paid') {
        statusMessage = `Worker mengembalikan status “${statusLabel(body.order.status)}”. Paket belum boleh dianggap aktif sampai server mengonfirmasi entitlement.`;
      }
      setOrderError([statusMessage, entitlementRefreshMessage].filter(Boolean).join(' '));
      return body.order;
    } catch (error) {
      setOrder((current) => current?.id === orderId && current.status === 'checking'
        ? { ...current, status: 'unknown' } : current);
      const failure = error as Error & { status?: number; code?: string };
      if (failure.status) {
        const code = failure.code ? ` · ${failure.code}` : '';
        if (failure.status >= 500) {
          setOrderError(`Worker merespons HTTP ${failure.status}${code}, tetapi layanan belum dapat memeriksa status pesanan. Ini bukan timeout jaringan dan bukan konfirmasi bahwa transaksi ditolak. ${failure.message} Coba lagi saat server tersedia.`);
        } else if (failure.status === 429) {
          setOrderError(`Worker merespons HTTP 429${code}; pemeriksaan dibatasi sementara, bukan ditolak karena validasi pembelian. ${failure.message} Tunggu sebentar, lalu coba lagi.`);
        } else {
          setOrderError(`Worker merespons HTTP ${failure.status}${code}; permintaan status belum berhasil. Status pesanan tidak berubah berdasarkan respons ini. ${failure.message}`);
        }
      } else {
        setOrderError(`${failure.message || 'Worker tidak dapat dihubungi.'} Tidak ada respons HTTP dari Worker; ini timeout/kegagalan koneksi, bukan konfirmasi pembayaran berhasil atau ditolak. Status pesanan belum diketahui; coba lagi saat koneksi stabil.`);
      }
      return null;
    } finally { setChecking(false); }
  }, [finishOrderUpdate, refreshData, syncNow, user]);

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
      setOrder((current) => current?.id === storedId ? current : { id: storedId, status: 'checking' });
      void checkOrder(storedId);
    }
  }, [checkOrder, isDemo, user]);

  const startGooglePlayCheckout = async (product: BillingProduct) => {
    if (!user || !isAndroidApp || isDemo || user.role !== 'owner' || user.accountStatus === 'suspended' || !isOnline
      || !product.androidAvailable || !googlePlayProducts[product.productCode]?.storeProduct) return;
    let checkoutRequestStarted = false;
    let checkoutOrderCreated = false;
    let checkoutOrderId: string | null = null;
    let purchaseCompleted = false;
    let verificationRequestStarted = false;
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
      // Confirm the Play product first: a missing product must not leave a server order behind.
      await getFreshGooglePlayPlan(product);
      checkoutRequestStarted = true;
      const response = await withTimeout((signal: AbortSignal) => workerApiFetch('/payments/google-play/checkout', {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ productCode: product.productCode, idempotencyKey }),
      }), GOOGLE_PLAY_RESTORE_TIMEOUT_MS,
      'Worker belum merespons checkout dalam 20 detik. Google Play belum dibuka; status pembuatan pesanan belum diketahui. Coba lagi dengan tombol paket yang sama.');
      if (!response.ok) throw await responseError(response, 'Pesanan Google Play belum dapat dibuat.');
      const result = await response.json() as { order?: BillingOrder; googlePlayAccountId?: string };
      if (!result.order || !ORDER_ID.test(result.order.id) || result.order.productCode !== product.productCode) throw new Error('Pesanan Google Play belum dapat diverifikasi.');
      setOrder(result.order);
      checkoutOrderId = result.order.id;
      safeSet(ACTIVE_ORDER_KEY(user.id), result.order.id);
      checkoutOrderCreated = true;
      if (result.order.status !== 'created') {
        finishOrderUpdate(result.order);
        let entitlementRefreshMessage = '';
        if (['paid', 'expired', 'refunded', 'revoked'].includes(result.order.status)) {
          try {
            await withTimeout(async () => {
              await refreshData();
              await syncNow();
            }, GOOGLE_PLAY_RESTORE_TIMEOUT_MS, 'Penyegaran kuota perangkat belum selesai dalam 20 detik.');
          } catch (error) {
            entitlementRefreshMessage = error instanceof Error
              ? `Status sudah diterima dari server, tetapi kuota perangkat belum diperbarui. ${error.message}`
              : 'Status sudah diterima dari server, tetapi kuota perangkat belum diperbarui.';
          }
        }
        const statusMessage = result.order.status !== 'paid'
          ? `Worker telah mengembalikan status “${statusLabel(result.order.status)}”; paket ini belum aktif. Periksa status server dan pulihkan transaksi yang tercatat di Play sebelum memulai pembelian lain.`
          : '';
        setOrderError([statusMessage, entitlementRefreshMessage].filter(Boolean).join(' '));
        return;
      }
      if (typeof result.googlePlayAccountId !== 'string' || !/^[0-9a-f]{32}$/.test(result.googlePlayAccountId)) {
        throw new Error('ID akun Google Play belum dapat diverifikasi.');
      }
      const transaction = await purchaseGooglePlayPlan(product, result.googlePlayAccountId);
      purchaseCompleted = true;
      awaitingVerification = true;
      if (!transaction.purchaseToken) throw new Error('Token pembelian Google Play tidak tersedia; panggilan verifikasi Worker belum dimulai.');
      verificationRequestStarted = true;
      const verificationReply = await withTimeout(async (signal: AbortSignal) => {
        const response = await workerApiFetch('/payments/google-play/verify', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
          body: JSON.stringify({ orderId: result.order!.id, purchaseToken: transaction.purchaseToken }),
        });
        const body = await response.json().catch(() => null) as GooglePlayVerificationResponse | null;
        return { response, body };
      }, GOOGLE_PLAY_RESTORE_TIMEOUT_MS,
      'Google Play sudah menerima transaksi, tetapi server belum menjawab verifikasi dalam 20 detik. Pesanan belum dianggap aktif; ikuti langkah pemulihan di bawah.');
      const { response: verified, body: verifiedResult } = verificationReply;
      if (!verified.ok) {
        const verificationError = new Error(verifiedResult?.error || 'Pembelian belum diverifikasi oleh server.') as Error & { status: number; code?: string; testPurchase?: boolean };
        verificationError.status = verified.status;
        if (typeof verifiedResult?.code === 'string') verificationError.code = verifiedResult.code;
        if (typeof verifiedResult?.testPurchase === 'boolean') verificationError.testPurchase = verifiedResult.testPurchase;
        awaitingVerification = verified.status === 404 || verified.status === 408 || verified.status === 429 || verified.status >= 500;
        throw verificationError;
      }
      if (!verifiedResult?.order || verifiedResult.order.id !== result.order.id || typeof verifiedResult.order.status !== 'string'
        || typeof verifiedResult.entitlementGranted !== 'boolean') {
        const malformedResponse = new Error('Worker merespons, tetapi format status order atau entitlement tidak valid.') as Error & { status: number; code?: string };
        malformedResponse.status = verified.status;
        if (typeof verifiedResult?.code === 'string') malformedResponse.code = verifiedResult.code;
        throw malformedResponse;
      }
      awaitingVerification = false;
      finishOrderUpdate(
        { ...verifiedResult.order, entitlementGranted: verifiedResult.entitlementGranted },
        verifiedResult.entitlementGranted,
      );
      if (verifiedResult.order.status === 'paid' && verifiedResult.entitlementGranted) {
        try {
          await withTimeout(async () => {
            await refreshData();
            await syncNow();
          }, GOOGLE_PLAY_RESTORE_TIMEOUT_MS,
          'Server sudah mengaktifkan paket, tetapi pembaruan kuota di perangkat masih berjalan. Buka kembali halaman ini atau periksa status server.');
        } catch (error) {
          setOrderError(error instanceof Error
            ? `Paket sudah aktif menurut server, tetapi kuota di perangkat belum diperbarui. ${error.message}`
            : 'Paket sudah aktif menurut server, tetapi kuota di perangkat belum diperbarui. Buka kembali halaman ini.');
        }
      } else {
        const providerStatus = verifiedResult.order.providerStatus ? ` Status Google Play: ${verifiedResult.order.providerStatus}.` : '';
        const testNote = verifiedResult.testPurchase
          ? ' Google Play menandai transaksi ini sebagai pembelian tes; masa berlaku tes tidak memberi pengecualian dari aturan durasi paket.' : '';
        setOrderError(`Google Play menerima transaksi, tetapi server belum mengaktifkan entitlement.${providerStatus}${testNote} Ikuti langkah pemulihan di bawah; jangan membeli paket lagi sebelum status pesanan dipastikan.`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Checkout Google Play belum dapat dimulai.';
      const failure = error as Error & { status?: number; code?: string; testPurchase?: boolean };
      if (awaitingVerification) googlePlaySyncRef.current.retryPending = true;
      if (/USER_CANCELED|cancelled|canceled/i.test(message)) {
        setOrderError('Pembelian dibatalkan di Google Play; paket belum aktif dan tidak ada kuota yang diberikan. Jika Play tetap mencatat transaksi, gunakan pemulihan di bawah sebelum mencoba lagi.');
      } else if (purchaseCompleted) {
        const activeOrderId = checkoutOrderId || (user ? safeGet(ACTIVE_ORDER_KEY(user.id)) : null);
        const reconciledOrder = activeOrderId && ORDER_ID.test(activeOrderId)
          ? await checkOrder(activeOrderId)
          : null;
        if (reconciledOrder?.status === 'paid' && reconciledOrder.entitlementGranted !== false) {
          googlePlaySyncRef.current.retryPending = false;
          return;
        }

        const statusSummary = reconciledOrder
          ? ` Pemeriksaan status terpisah dari server saat ini mencatat “${statusLabel(reconciledOrder.status)}”; paket belum aktif.`
          : ' Pemeriksaan status terpisah belum mendapat hasil; status pesanan masih belum diketahui.';
        const responseSummary = failure.status
          ? `Worker merespons HTTP ${failure.status}${failure.code ? ` · ${failure.code}` : ''}.`
          : verificationRequestStarted
            ? 'Panggilan verifikasi tidak menerima respons HTTP dari Worker (timeout/koneksi terputus); ini bukan bukti transaksi ditolak atau berhasil.'
            : 'Panggilan verifikasi Worker belum dimulai karena token pembelian tidak tersedia.';
        const testNote = failure.testPurchase
          ? ' Google Play menandai transaksi sebagai pembelian tes; masa berlaku tes yang dipercepat tetap tidak melewati validasi durasi paket produksi.' : '';
        const reason = failure.code === 'GOOGLE_PLAY_EXPIRY_MISMATCH'
          ? `Backend menolak validasi masa berlaku transaksi (${failure.code}); entitlement tidak diaktifkan.${testNote}`
          : failure.status === 404
            ? `Worker merespons HTTP 404: token atau pesanan belum ditemukan; ini respons server, bukan timeout. ${message}`
            : failure.status && failure.status >= 400 && failure.status < 500
              && ![408, 429].includes(failure.status)
              ? `Backend merespons HTTP ${failure.status} dengan konflik atau penolakan permintaan; ini bukan timeout koneksi. ${message}`
              : failure.status
                ? `Worker merespons, tetapi verifikasi belum menghasilkan konfirmasi entitlement. ${message}`
                : `Verifikasi belum mendapat jawaban dari Worker. ${message}`;
        setOrderError(`${responseSummary} ${reason}${statusSummary} Ikuti langkah pemulihan di bawah dan jangan membeli ulang sebelum status pesanan dipastikan.`);
      } else if (checkoutOrderCreated) {
        setOrderError(`Checkout belum menghasilkan status pembayaran yang diverifikasi. Pesanan server belum mengaktifkan paket. ${message} Periksa riwayat Play; jika transaksi tercatat, gunakan pemulihan di bawah. Jangan membeli ulang sebelum statusnya jelas.`);
      } else if (failure.status) {
        setOrderError(`Worker merespons HTTP ${failure.status}${failure.code ? ` · ${failure.code}` : ''} sebelum checkout Google Play dimulai. ${message} Tidak ada entitlement yang diaktifkan.`);
      } else if (checkoutRequestStarted) {
        setOrderError(`Panggilan checkout tidak menerima respons HTTP dari Worker (timeout/koneksi terputus). Google Play belum dibuka oleh aplikasi dan status pesanan belum diketahui. ${message} Periksa koneksi lalu coba lagi dengan tombol yang sama.`);
      } else if (PLAY_PRODUCT_MISSING.test(message)) {
        setOrderError(`${message} ${PLAY_PRODUCT_HINT}`);
      } else {
        setOrderError(message);
      }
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
    await runExclusively(googlePlaySyncRef.current, async () => {
      googlePlaySyncRef.current.retryPending = false;
      const startedAt = Date.now();
      googlePlaySyncRef.current.lastAttemptAt = startedAt;
      const restoreDeadline = startedAt + GOOGLE_PLAY_RESTORE_TOTAL_TIMEOUT_MS;
      const nextTimeoutMs = () => {
        const remaining = restoreDeadline - Date.now();
        if (remaining <= 0) throw new TimeoutError('Pemulihan Google Play melewati batas total 60 detik. Coba lagi untuk memulai pemeriksaan baru.');
        return Math.min(GOOGLE_PLAY_RESTORE_TIMEOUT_MS, remaining);
      };
      const timeoutMessage = (timeoutMs: number, service: 'play' | 'worker' | 'refresh') => {
        if (timeoutMs < GOOGLE_PLAY_RESTORE_TIMEOUT_MS) return 'Pemulihan Google Play mencapai batas total 60 detik. Hasil yang belum terkonfirmasi dapat dicoba kembali.';
        if (service === 'play') return 'Google Play belum merespons dalam 20 detik. Pastikan Play Store dan koneksi aktif, lalu coba lagi.';
        if (service === 'worker') return 'Worker belum merespons dalam 20 detik. Hasil verifikasi belum diketahui; pesanan tetap menunggu dan aman untuk diperiksa kembali.';
        return 'Penyegaran kuota perangkat belum selesai dalam 20 detik. Status pesanan tetap mengikuti hasil server.';
      };

      try {
        const productIds = new Set((catalog.products || [])
          .map((product) => product.googlePlayProductId)
          .filter((productId): productId is string => Boolean(productId)));
        const playTimeoutMs = nextTimeoutMs();
        const purchases = (await withTimeout(
          () => getGooglePlayPurchases(), playTimeoutMs,
          timeoutMessage(playTimeoutMs, 'play'),
        )).filter((purchase) => productIds.has(purchase.productIdentifier));
        if (!purchases.length) {
          if (!silent) setOrderError('Google Play tidak menemukan pembelian prepaid yang dapat diperiksa. Akses yang sudah terverifikasi tetap tidak berubah.');
          return;
        }

        let bestOrder: BillingOrder | null = null;
        let bestEntitlementGranted = false;
        let bestTestPurchase = false;
        let bestExpiry = Number.NEGATIVE_INFINITY;
        let backendConflict = false;
        let backendConflictMessage = '';
        let pendingVerification = false;
        let pendingMessage = '';
        let verificationRejection: { status: number; code?: string; message: string } | null = null;
        let entitlementRefreshMessage = '';

        for (const purchase of purchases) {
          if (!purchase.purchaseToken) continue;
          if (Date.now() >= restoreDeadline) {
            pendingVerification = true;
            shouldRetry = true;
            pendingMessage = 'Pemulihan Google Play mencapai batas total 60 detik. Sisa pembelian belum dikirim ke server.';
            break;
          }

          let response: Response;
          let result: GooglePlayVerificationResponse | null;
          try {
            const requestTimeoutMs = nextTimeoutMs();
            // Client abort may not stop an already-arrived Worker request; re-verifying the same token is idempotent by order/token hash.
            const reply = await withTimeout(async (signal: AbortSignal) => {
              const received = await workerApiFetch('/payments/google-play/verify', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
                body: JSON.stringify({ purchaseToken: purchase.purchaseToken }),
              });
              const body = await received.json().catch(() => null) as GooglePlayVerificationResponse | null;
              return { response: received, body };
            }, requestTimeoutMs, timeoutMessage(requestTimeoutMs, 'worker'));
            response = reply.response;
            result = reply.body;
          } catch (error) {
            pendingVerification = true;
            shouldRetry = true;
            pendingMessage = error instanceof TimeoutError
              ? `Tidak ada respons HTTP dari Worker sebelum timeout. Status belum diketahui; ini bukan penolakan validasi. ${error.message}`
              : `Panggilan ke Worker gagal sebelum menerima respons HTTP. Status belum diketahui dan permintaan mungkin sempat diproses; ini bukan penolakan backend. ${error instanceof Error ? error.message : ''}`;
            continue;
          }

          const responseMessage = typeof result?.error === 'string' && result.error.trim()
            ? result.error.trim().slice(0, 320) : `Worker mengembalikan HTTP ${response.status}.`;
          if (response.status === 409) {
            backendConflict = true;
            const code = result?.code ? ` · ${result.code}` : '';
            const testNote = result?.code === 'GOOGLE_PLAY_EXPIRY_MISMATCH' && result.testPurchase === true
              ? ' Google Play menandai transaksi ini sebagai pembelian tes; masa berlaku uji dipercepat tidak melewati validasi paket produksi.' : '';
            backendConflictMessage = `Worker merespons HTTP 409${code}: ${responseMessage}${testNote} Ini adalah respons backend, bukan timeout; entitlement tidak diaktifkan.`;
            continue;
          }
          if (!response.ok) {
            if (response.status === 429 || response.status >= 500 || response.status === 408) {
              pendingVerification = true;
              shouldRetry = true;
              pendingMessage = `Worker merespons HTTP ${response.status}${result?.code ? ` · ${result.code}` : ''}; verifikasi belum selesai, bukan timeout browser atau konfirmasi validasi sukses. ${responseMessage}`;
            } else {
              verificationRejection = {
                status: response.status, code: result?.code, message: responseMessage,
              };
              // A missing token/order can become visible after Play/checkout synchronization catches up.
              if (response.status === 404) shouldRetry = true;
            }
            continue;
          }
          if (!result?.order || !ORDER_ID.test(result.order.id) || typeof result.order.status !== 'string'
            || typeof result.entitlementGranted !== 'boolean') {
            pendingVerification = true;
            shouldRetry = true;
            pendingMessage = 'Worker menjawab, tetapi format hasil verifikasi belum dapat dipastikan.';
            continue;
          }
          const nextExpiry = Date.parse(result.order.licenseExpiresAt || '');
          const score = Number.isFinite(nextExpiry) ? nextExpiry : Number.NEGATIVE_INFINITY;
          if (!bestOrder || (result.entitlementGranted && !bestEntitlementGranted)
            || (result.entitlementGranted === bestEntitlementGranted && score > bestExpiry)) {
            bestOrder = result.order;
            bestEntitlementGranted = result.entitlementGranted;
            bestTestPurchase = result.testPurchase === true;
            bestExpiry = score;
          }
        }

        if (!bestOrder && (backendConflict || verificationRejection) && user) {
          const activeOrderId = safeGet(ACTIVE_ORDER_KEY(user.id));
          if (activeOrderId && ORDER_ID.test(activeOrderId)) await checkOrder(activeOrderId, false);
        }

        if (bestOrder) {
          // Update visible order state immediately; do not finalize a paid row unless the Worker granted entitlement.
          finishOrderUpdate({ ...bestOrder, entitlementGranted: bestEntitlementGranted }, bestEntitlementGranted);
          if (['paid', 'expired', 'refunded', 'revoked'].includes(bestOrder.status)) {
            try {
              const refreshTimeoutMs = nextTimeoutMs();
              await withTimeout(async () => {
                await refreshData();
                await syncNow();
              }, refreshTimeoutMs, timeoutMessage(refreshTimeoutMs, 'refresh'));
            } catch (error) {
              // Avoid auto-starting a duplicate refresh while a timed-out, non-abortable refresh may still be running.
              if (!(error instanceof TimeoutError)) shouldRetry = true;
              entitlementRefreshMessage = error instanceof Error
                ? `Server telah memeriksa pesanan, tetapi pembaruan kuota di perangkat belum selesai. ${error.message}`
                : 'Server telah memeriksa pesanan, tetapi pembaruan kuota di perangkat belum selesai; coba lagi.';
            }
          }

          const messages: string[] = [];
          if (pendingVerification) messages.push(`Sebagian pembelian masih menunggu verifikasi. ${pendingMessage || 'Lisensi server yang telah diverifikasi tetap dipertahankan; coba lagi saat koneksi tersedia.'}`);
          if (verificationRejection) messages.push(`Backend merespons HTTP ${verificationRejection.status}${verificationRejection.code ? ` (${verificationRejection.code})` : ''}: ${verificationRejection.message} Kuota tidak diaktifkan untuk pembelian yang ditolak.`);
          if (backendConflict) messages.push(backendConflictMessage || 'Backend menolak detail pembelian; entitlement tidak diaktifkan.');
          if (entitlementRefreshMessage) messages.push(entitlementRefreshMessage);
          if (!bestEntitlementGranted || bestOrder.status !== 'paid') {
            const providerNote = bestOrder.providerStatus ? ` Status Google Play: ${bestOrder.providerStatus}.` : '';
            const testNote = bestTestPurchase
              ? ' Google Play menandai transaksi ini sebagai pembelian tes; masa berlaku tes tidak membuatnya memenuhi durasi paket produksi.' : '';
            messages.push(`Server telah memeriksa pembelian, tetapi entitlement belum aktif.${providerNote}${testNote} Periksa kembali status pesanan.`);
          }
          setOrderError(messages.join(' '));
          return;
        }

        if (backendConflict) setOrderError(backendConflictMessage || 'Backend menolak detail pembelian; entitlement tidak diaktifkan.');
        else if (verificationRejection) setOrderError(`Backend merespons HTTP ${verificationRejection.status}${verificationRejection.code ? ` (${verificationRejection.code})` : ''}: ${verificationRejection.message} Ini adalah respons penolakan/pencarian server, bukan timeout pemanggilan. Lisensi tidak diaktifkan.`);
        else if (pendingVerification) setOrderError(`Verifikasi Google Play tertunda. ${pendingMessage || 'Worker belum memberikan hasil; lisensi server yang telah diverifikasi tidak diubah. Coba lagi saat koneksi tersedia.'}`);
        else if (!silent) setOrderError('Tidak ada pembelian Google Play yang cocok dengan akun BukuTamu ini. Kuota hanya dapat dipulihkan setelah verifikasi server.');
      } catch (error) {
        shouldRetry = true;
        setOrderError(error instanceof Error
          ? `Pemulihan Google Play berhenti menunggu atau belum dapat diselesaikan. Lisensi yang sudah diverifikasi tidak diubah. ${error.message}`
          : 'Pemulihan Google Play belum dapat diselesaikan. Lisensi server yang telah diverifikasi tidak diubah; coba kembali saat koneksi tersedia.');
      } finally {
        googlePlaySyncRef.current.retryPending = shouldRetry;
      }
    }, () => {
      setRestoringGooglePlay(true);
      if (!silent) setOrderError('');
    }, () => setRestoringGooglePlay(false));
  }, [catalog, checkOrder, finishOrderUpdate, isAndroidApp, isDemo, refreshData, syncNow, user]);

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
  const showGooglePlayRecoveryGuide = Boolean(canBuy && isAndroidApp
    && (orderError || (order && order.status !== 'paid')));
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
        {(() => {
          const readyPlans = products.filter((product) => !isAndroidApp || Boolean(googlePlayProducts[product.productCode]?.storeProduct));
          const otherPlans = products.filter((product) => !readyPlans.includes(product));
          const renderPlan = (product: BillingProduct) => {
            const storeProduct = googlePlayProducts[product.productCode]?.storeProduct;
            const canStartPlayCheckout = isAndroidApp && canBuy && isOnline && product.androidAvailable
              && Boolean(storeProduct) && !googlePlayProductsLoading;
            const amountLabel = isAndroidApp && storeProduct ? storeProduct.priceString : formatIdr(product.amountIdr);
            const checkoutLabel = !isAndroidApp ? 'Tersedia di aplikasi Android'
              : !product.androidAvailable ? 'Google Play belum diaktifkan'
                : googlePlayProductsLoading ? 'Memeriksa Google Play…'
                  : storeProduct ? 'Beli via Google Play' : 'Produk belum tersedia di Play';
            const detailOpen = openPlanDetail === product.productCode;
            return <article className="payment-plan payment-plan--premium" data-product-code={product.productCode} key={product.productCode}>
              <div className="payment-plan__heading"><div><Badge tone={product.productCode === 'unlimited' ? 'gold' : 'green'}>{product.name}</Badge><p>{product.durationMonths ? `${product.durationMonths} bulan` : 'Durasi paket belum tersedia'}</p></div><strong>{amountLabel}</strong></div>
              <div className="payment-plan__quota"><Check size={15} />{formatGuests(product.guestLimit)}</div>
              <button type="button" className="payment-plan__toggle" aria-expanded={detailOpen} onClick={() => setOpenPlanDetail(detailOpen ? null : product.productCode)}>{detailOpen ? 'Tutup detail' : 'Lihat detail'}</button>
              {detailOpen && <p className="payment-plan__description">{product.durationMonths ? `Berlaku ${product.durationMonths} bulan` : 'Masa berlaku belum tersedia'} · {formatGuests(product.guestLimit)}. Pembayaran prepaid melalui Google Play; kuota aktif setelah server memverifikasi transaksi.</p>}
              <Button size="sm" variant="secondary" disabled={!canStartPlayCheckout || checkoutCode !== null || restoringGooglePlay} loading={checkoutCode === product.productCode} onClick={() => void startGooglePlayCheckout(product)}>
                {checkoutLabel}
              </Button>
            </article>;
          };
          return <>
            <div className="payment-plan-grid">{readyPlans.map(renderPlan)}</div>
            {otherPlans.length > 0 && <>
              <button type="button" className="payment-other-toggle" aria-expanded={showOtherPlans} onClick={() => setShowOtherPlans((value) => !value)}>
                {showOtherPlans ? 'Sembunyikan' : `Paket lain (${otherPlans.length}) · belum tersedia`}
              </button>
              {showOtherPlans && <div className="payment-plan-grid">{otherPlans.map(renderPlan)}</div>}
            </>}
          </>;
        })()}
        <div className="payment-provider-note payment-provider-note--muted">
          <Info size={18} /><div><strong>Android: Google Play prepaid</strong><p>{catalog.providers.googlePlay.operational
            ? isAndroidApp
              ? googlePlayProductsLoading ? 'Memeriksa ketersediaan tiap product ID, base plan, dan harga melalui Play Store…'
                : googlePlayProductsError ? `Google Play belum dapat diperiksa: ${googlePlayProductsError}`
                  : 'Checkout Google Play diaktifkan Super Admin. Produk, base plan, dan harga diperiksa Play Store; pembelian dan pemulihan tetap diverifikasi backend.'
              : 'Integrasi server tersedia, tetapi pembelian hanya ditawarkan dari aplikasi Android setelah Play Store mengembalikan produk dan harga yang cocok.'
            : !catalog.providers.googlePlay.verificationAvailable
              ? 'Service account Google Play Developer API atau nama paket belum lengkap; checkout, verifikasi, dan pemulihan tidak tersedia. Produk/base plan Play Console tetap dikelola operator.'
              : 'Checkout baru dijeda karena provider Google Play belum diaktifkan Super Admin. Persetujuan aktivasi dicatat di audit; verifikasi dan pemulihan transaksi yang sudah ada tetap tersedia.'}</p>
            {isAndroidApp && canBuy && catalog.providers.googlePlay.verificationAvailable && <div className="payment-order__actions">
              <Button size="sm" variant="secondary" icon={<RefreshCw size={15} />} loading={restoringGooglePlay}
                disabled={!isOnline || checkoutCode !== null || restoringGooglePlay || checking} onClick={() => void restoreGooglePlayPurchases()}>
                Pulihkan / periksa pembelian Google Play
              </Button>
              <small>Riwayat Play hanya kandidat; backend mencocokkan token, akun, produk, dan base plan sebelum lisensi berlaku. Jika pemeriksaan tertunda, lisensi terverifikasi sebelumnya tidak dihapus.</small>
            </div>}
          </div>
        </div>
      </>}
    </>}

    {showGooglePlayRecoveryGuide && !showRecoveryGuide && <Button size="sm" variant="secondary" onClick={() => setShowRecoveryGuide(true)}>Lihat langkah pemulihan</Button>}
    {showGooglePlayRecoveryGuide && showRecoveryGuide && <section className="payment-recovery" aria-labelledby="payment-recovery-title">
      <h4 id="payment-recovery-title">Jika paket belum aktif atau status belum pasti</h4>
      <ol>
        <li>Pastikan koneksi internet aktif dan Play Store menggunakan akun Google yang sama saat membeli. Di Play Store, buka <strong>Profil → Pembayaran &amp; langganan → Anggaran &amp; histori</strong> (nama menu dapat berbeda) dan pastikan transaksi tercatat. Jika masih diproses, tunggu; jangan membayar dua kali.</li>
        <li>Kembali ke sini lalu tekan <strong>Pulihkan / periksa pembelian Google Play</strong> jika tombol tersedia. Jika katalog belum muncul, tekan <strong>Coba lagi</strong> pada pesan katalog. Aplikasi mengirim pembelian sebagai kandidat; hanya Worker/backend yang memeriksa token, akun, produk, base plan, dan masa berlaku lalu dapat mengaktifkan entitlement.</li>
        <li>Tekan <strong>Periksa status di server</strong> pada pesanan. Status server menentukan hasil. Timeout/koneksi terputus tanpa respons berarti status belum diketahui—coba lagi saat online; itu bukan bukti sukses atau penolakan. Respons HTTP 409 berarti backend merespons konflik/penolakan, bukan timeout; kode <code>GOOGLE_PLAY_EXPIRY_MISMATCH</code> khusus menandakan masa berlaku tidak cocok dengan durasi paket.</li>
        <li>Jika status tetap dibuat, menunggu, atau ditahan untuk pemeriksaan, jangan membuat pembayaran baru sebelum pesanan ini jelas. Jika tersedia, catat ID pesanan di bawah dan hubungi dukungan resmi; jangan kirim token pembelian. Jika server sudah mengonfirmasi pembayaran tetapi kuota perangkat belum berubah, buka ulang aplikasi lalu periksa status lagi.</li>
      </ol>
    </section>}

    {order && <div className="payment-order">
      <div><strong>{order.productName || order.productCode || 'Pesanan Google Play'}</strong><Badge tone={order.status === 'paid' && order.entitlementGranted !== false ? 'green' : order.status === 'failed' || order.status === 'expired' || order.status === 'refunded' || order.status === 'revoked' ? 'red' : 'gold'} dot>{statusLabel(order.status)}</Badge></div>
      <p>{order.status === 'checking'
        ? 'Aplikasi sedang meminta status terbaru dari server.'
        : order.status === 'paid' && order.entitlementGranted === false
          ? 'Server mencatat pembayaran, tetapi entitlement belum dikonfirmasi. Paket belum dianggap aktif.'
          : order.status === 'paid'
            ? 'Status server menunjukkan pembayaran terverifikasi. Kuota yang berlaku tetap mengikuti entitlement server; jika belum terlihat di perangkat, ikuti panduan pemulihan.'
            : order.status === 'not_found'
              ? 'Worker belum menemukan pesanan ini. Status entitlement tidak berubah berdasarkan respons tersebut.'
              : 'Hanya status entitlement yang dikonfirmasi server dapat mengaktifkan kuota.'}</p>
      <small className="payment-order__id">ID pesanan: <code>{order.id}</code></small>
      <div className="payment-order__actions">
        <Button size="sm" variant="secondary" loading={checking} disabled={!isOnline || checkoutCode !== null || restoringGooglePlay} onClick={() => void checkOrder(order.id)}>Periksa status di server</Button>
      </div>
      {orderError && <p className="payment-order__error" role="status">{orderError}</p>}
      {order.licenseExpiresAt && order.status === 'paid' && <small>Lisensi berlaku sampai {new Date(order.licenseExpiresAt).toLocaleDateString('id-ID')}.</small>}
    </div>}
    {!order && orderError && <div className="payment-notice payment-notice--error"><AlertTriangle size={17} /><span>{orderError}</span></div>}
    <p className="payment-security-note"><Info size={14} />Status Google Play dari perangkat tidak memberikan lisensi. Perubahan kuota hanya berlaku setelah verifikasi backend.</p>
  </section>;
}
