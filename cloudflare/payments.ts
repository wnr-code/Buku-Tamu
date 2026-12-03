import type { Env } from './env';
import { googlePlayRuntimeConfigured } from './google-play';

export type PaymentProvider = 'trakteer' | 'xendit' | 'midtrans' | 'google_play';
export type MidtransEnvironment = 'sandbox' | 'production';
export type VerifiedPaymentStatus = 'pending' | 'paid' | 'failed' | 'expired' | 'refunded' | 'revoked' | 'review_required';

export function midtransEnvironment(env: Env): MidtransEnvironment | null {
  const value = env.MIDTRANS_ENVIRONMENT?.trim().toLowerCase();
  return value === 'sandbox' || value === 'production' ? value : null;
}

export function paymentProviderRuntime(env: Env): Record<PaymentProvider, { configured: boolean; checkoutImplemented: boolean }> {
  return {
    trakteer: { configured: Boolean(env.TRAKTEER_WEBHOOK_TOKEN && env.TRAKTEER_WEBHOOK_TOKEN.length >= 16), checkoutImplemented: false },
    xendit: { configured: Boolean(env.XENDIT_SECRET_KEY && env.XENDIT_WEBHOOK_TOKEN), checkoutImplemented: false },
    midtrans: {
      configured: Boolean(env.MIDTRANS_SERVER_KEY && env.MIDTRANS_SERVER_KEY.length >= 8
        && env.MIDTRANS_SIGNATURE_SECRET_KEY && env.MIDTRANS_SIGNATURE_SECRET_KEY.length >= 8
        && midtransEnvironment(env) && env.MIDTRANS_SIGNATURE_CONFIG_VERIFIED === 'verified'),
      checkoutImplemented: true,
    },
    // Play checkout requires Developer API credentials plus operator acknowledgement; RTDN is optional.
    google_play: { configured: googlePlayRuntimeConfigured(env), checkoutImplemented: true },
  };
}

function hex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function sha256(value: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

/** Constant-time comparison for equal-length UTF-8 secrets; no secret is returned or logged. */
export async function verifyWebhookToken(received: string, expected: string | undefined): Promise<boolean> {
  if (!expected || expected.length < 16 || !received || received.length > 512) return false;
  const encoder = new TextEncoder();
  const left = await crypto.subtle.digest('SHA-256', encoder.encode(received));
  const right = await crypto.subtle.digest('SHA-256', encoder.encode(expected));
  const a = new Uint8Array(left); const b = new Uint8Array(right);
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
}

export async function readBoundedRequestText(request: Request, maximumBytes = 16_384): Promise<string> {
  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > maximumBytes) throw new RangeError('PAYLOAD_TOO_LARGE');
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) { await reader.cancel(); throw new RangeError('PAYLOAD_TOO_LARGE'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export interface VerifiedTrakteerReceipt {
  transactionId: string;
  payloadHash: string;
}

/** Parses only the receipt identifier. Supporter PII and raw payloads are deliberately discarded. */
export async function parseTrakteerReceipt(raw: string): Promise<VerifiedTrakteerReceipt | null> {
  if (!raw || new TextEncoder().encode(raw).byteLength > 16_384) return null;
  try {
    const body = JSON.parse(raw) as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const transactionId = (body as Record<string, unknown>).transaction_id;
    if (typeof transactionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$/.test(transactionId)) return null;
    return { transactionId, payloadHash: await sha256(raw) };
  } catch { return null; }
}

export interface MidtransNotification {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  signatureKey: string;
}

export interface MidtransStatus {
  orderId: string;
  transactionId: string;
  statusCode: string;
  grossAmount: string;
  currency: string;
  transactionStatus: string;
  fraudStatus?: string;
  paymentType?: string;
}

const MIDTRANS_ORDER_ID = /^[A-Za-z0-9._~-]{1,50}$/;
const MIDTRANS_GROSS_AMOUNT = /^(?:0|[1-9]\d{0,11})(?:\.(\d{1,2}))?$/;
const SHA512_HEX = /^[0-9a-f]{128}$/i;
const STATUS_CODE = /^\d{3}$/;

/** Normalize an IDR amount without floating-point arithmetic; fractional rupiah are rejected. */
export function normalizeIdrGrossAmount(value: unknown): string | null {
  if (typeof value !== 'string' || !MIDTRANS_GROSS_AMOUNT.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  if (fraction && /[1-9]/.test(fraction)) return null;
  return whole;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** Discards all notification fields except those needed for signature verification and order lookup. */
export function parseMidtransNotification(raw: string): MidtransNotification | null {
  if (!raw || new TextEncoder().encode(raw).byteLength > 16_384) return null;
  try {
    const body: unknown = JSON.parse(raw);
    if (!isRecord(body)) return null;
    const orderId = body.order_id;
    const statusCode = typeof body.status_code === 'string' ? body.status_code : '';
    const grossAmount = body.gross_amount;
    const signatureKey = body.signature_key;
    if (typeof orderId !== 'string' || !MIDTRANS_ORDER_ID.test(orderId)
      || !STATUS_CODE.test(statusCode) || typeof grossAmount !== 'string'
      || normalizeIdrGrossAmount(grossAmount) === null
      || typeof signatureKey !== 'string' || !SHA512_HEX.test(signatureKey)) return null;
    return { orderId, statusCode, grossAmount, signatureKey };
  } catch { return null; }
}

/** Verify Midtrans HTTP Notification SHA-512 using the server-only Signature Secret Key. */
export async function verifyMidtransNotification(
  notification: MidtransNotification, secret: string | undefined, previousSecret?: string,
): Promise<boolean> {
  if (!secret || secret.length < 8 || !SHA512_HEX.test(notification.signatureKey)) return false;
  const received = notification.signatureKey.toLowerCase();
  let matched = false;
  const candidates = [secret, ...(previousSecret && previousSecret !== secret && previousSecret.length >= 8 ? [previousSecret] : [])];
  for (const candidate of candidates) {
    const input = `${notification.orderId}${notification.statusCode}${notification.grossAmount}${candidate}`;
    const expected = hex(await crypto.subtle.digest('SHA-512', new TextEncoder().encode(input)));
    let difference = expected.length ^ received.length;
    for (let index = 0; index < expected.length; index += 1) {
      difference |= expected.charCodeAt(index) ^ (received.charCodeAt(index) || 0);
    }
    matched ||= difference === 0;
  }
  return matched;
}

/** Parses only the transaction facts needed for reconciliation; unknown provider fields are ignored. */
export function parseMidtransStatus(value: unknown): MidtransStatus | null {
  if (!isRecord(value)) return null;
  const orderId = value.order_id;
  const transactionId = value.transaction_id;
  const statusCode = typeof value.status_code === 'string' || typeof value.status_code === 'number' ? String(value.status_code) : '';
  const grossAmount = value.gross_amount;
  const currency = value.currency;
  const transactionStatus = value.transaction_status;
  const fraudStatus = value.fraud_status;
  const paymentType = value.payment_type;
  if (typeof orderId !== 'string' || !MIDTRANS_ORDER_ID.test(orderId)
    || typeof transactionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$/.test(transactionId)
    || !STATUS_CODE.test(statusCode) || typeof grossAmount !== 'string'
    || normalizeIdrGrossAmount(grossAmount) === null || currency !== 'IDR'
    || typeof transactionStatus !== 'string' || !/^[a-z_]{1,40}$/.test(transactionStatus)
    || (fraudStatus !== undefined && (typeof fraudStatus !== 'string' || !['accept', 'deny', 'challenge'].includes(fraudStatus)))
    || (paymentType !== undefined && (typeof paymentType !== 'string' || !/^[a-z_]{1,40}$/.test(paymentType)))) return null;
  return {
    orderId, transactionId, statusCode, grossAmount, currency, transactionStatus,
    fraudStatus: typeof fraudStatus === 'string' ? fraudStatus : undefined,
    paymentType: typeof paymentType === 'string' ? paymentType : undefined,
  };
}

export function mapMidtransStatus(status: MidtransStatus): VerifiedPaymentStatus {
  const paidStatus = status.transactionStatus === 'settlement'
    || (status.transactionStatus === 'capture' && status.paymentType === 'credit_card');
  if (paidStatus && status.statusCode === '200' && (!status.fraudStatus || status.fraudStatus === 'accept')) return 'paid';
  if (status.fraudStatus === 'challenge' || paidStatus) return 'review_required';
  if (status.transactionStatus === 'pending' || status.transactionStatus === 'authorize') return 'pending';
  if (status.transactionStatus === 'expire') return 'expired';
  if (['deny', 'cancel', 'failure'].includes(status.transactionStatus)) return 'failed';
  if (['refund', 'partial_refund'].includes(status.transactionStatus)) return 'refunded';
  if (['chargeback', 'partial_chargeback'].includes(status.transactionStatus)) return 'revoked';
  return 'review_required';
}

function authorization(serverKey: string): string {
  return `Basic ${btoa(`${serverKey}:`)}`;
}

function midtransSnapOrigin(environment: MidtransEnvironment): string {
  return environment === 'production' ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com';
}

function midtransApiOrigin(environment: MidtransEnvironment): string {
  return environment === 'production' ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
}

async function readBoundedResponseText(response: Response, maximumBytes = 16_384): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) { await reader.cancel(); throw new RangeError('PAYLOAD_TOO_LARGE'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export interface MidtransOrderInput {
  orderId: string;
  productCode: string;
  productName: string;
  amountIdr: number;
}

export interface MidtransSnapSession {
  token: string;
  redirectUrl: string;
}

/** Create a Snap session from a server-owned order. No client-supplied amount is accepted here. */
export async function createMidtransSnapSession(env: Env, order: MidtransOrderInput): Promise<MidtransSnapSession> {
  const environment = midtransEnvironment(env);
  const serverKey = env.MIDTRANS_SERVER_KEY;
  if (!environment || !serverKey || !paymentProviderRuntime(env).midtrans.configured) throw new Error('MIDTRANS_NOT_CONFIGURED');
  if (!MIDTRANS_ORDER_ID.test(order.orderId) || !/^[a-z0-9_]{1,40}$/.test(order.productCode)
    || !Number.isSafeInteger(order.amountIdr) || order.amountIdr <= 0
    || !order.productName.trim() || order.productName.length > 50) throw new Error('MIDTRANS_INVALID_ORDER');
  const origin = midtransSnapOrigin(environment);
  const response = await fetch(`${origin}/snap/v1/transactions`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: authorization(serverKey) },
    body: JSON.stringify({
      transaction_details: { order_id: order.orderId, gross_amount: order.amountIdr },
      item_details: [{ id: order.productCode, price: order.amountIdr, quantity: 1, name: order.productName }],
      credit_card: { secure: true },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const raw = await readBoundedResponseText(response);
  if (response.status !== 201) throw new Error('MIDTRANS_SESSION_FAILED');
  let result: unknown;
  try { result = JSON.parse(raw); } catch { throw new Error('MIDTRANS_INVALID_SESSION_RESPONSE'); }
  if (!isRecord(result) || typeof result.token !== 'string' || result.token.length < 8 || result.token.length > 512
    || typeof result.redirect_url !== 'string' || result.redirect_url.length > 2048) throw new Error('MIDTRANS_INVALID_SESSION_RESPONSE');
  let redirect: URL;
  try { redirect = new URL(result.redirect_url); } catch { throw new Error('MIDTRANS_INVALID_SESSION_RESPONSE'); }
  if (redirect.origin !== origin || !redirect.pathname.startsWith('/snap/v2/vtweb/')) throw new Error('MIDTRANS_INVALID_SESSION_RESPONSE');
  return { token: result.token, redirectUrl: redirect.toString() };
}

/** Server-to-server transaction status request. The response is independently checked against our order. */
export async function getMidtransStatus(env: Env, orderId: string): Promise<MidtransStatus | null> {
  const environment = midtransEnvironment(env);
  const serverKey = env.MIDTRANS_SERVER_KEY;
  if (!environment || !serverKey || !paymentProviderRuntime(env).midtrans.configured) throw new Error('MIDTRANS_NOT_CONFIGURED');
  if (!MIDTRANS_ORDER_ID.test(orderId)) throw new Error('MIDTRANS_INVALID_ORDER');
  const response = await fetch(`${midtransApiOrigin(environment)}/v2/${encodeURIComponent(orderId)}/status`, {
    method: 'GET',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: authorization(serverKey) },
    signal: AbortSignal.timeout(8_000),
  });
  const raw = await readBoundedResponseText(response);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('MIDTRANS_STATUS_UNAVAILABLE');
  let result: unknown;
  try { result = JSON.parse(raw); } catch { throw new Error('MIDTRANS_INVALID_STATUS_RESPONSE'); }
  const status = parseMidtransStatus(result);
  if (!status) throw new Error('MIDTRANS_INVALID_STATUS_RESPONSE');
  return status;
}
