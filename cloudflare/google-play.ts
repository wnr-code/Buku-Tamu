import type { Env } from './env';

const PLAY_PACKAGE_NAME = 'id.bukutamu.app';
const PLAY_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ANDROID_PUBLISHER_ORIGIN = 'https://androidpublisher.googleapis.com';
const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const PLAY_TOKEN = /^[A-Za-z0-9._~+/=-]{20,4096}$/;
const PLAY_PRODUCT_ID = /^[A-Za-z0-9._-]{1,100}$/;
const PLAY_BASE_PLAN_ID = /^[A-Za-z0-9._-]{1,100}$/;
const GOOGLE_EMAIL = /^[A-Za-z0-9._%+-]{1,200}@[A-Za-z0-9.-]{1,200}$/;
const OAUTH_ERROR_CODES = new Set(['invalid_grant', 'invalid_client', 'unauthorized_client', 'invalid_scope', 'unsupported_grant_type', 'access_denied']);
const PUBLISHER_ERROR_STATUSES = new Set([
  'PERMISSION_DENIED', 'UNAUTHENTICATED', 'RESOURCE_EXHAUSTED', 'INVALID_ARGUMENT',
  'FAILED_PRECONDITION', 'INTERNAL', 'UNAVAILABLE', 'NOT_FOUND', 'DEADLINE_EXCEEDED',
]);
const PUBLISHER_ERROR_REASONS = new Set([
  'accessNotConfigured', 'forbidden', 'authError', 'rateLimitExceeded',
  'userRateLimitExceeded', 'dailyLimitExceeded', 'insufficientPermissions',
]);

type GooglePlayApiStage = 'OAUTH' | 'PUBLISHER';

export class GooglePlayDeveloperApiError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'GooglePlayDeveloperApiError';
  }
}

function safeGoogleErrorDetail(stage: GooglePlayApiStage, raw: string): string | null {
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return null; }
  if (!isRecord(payload)) return null;
  if (stage === 'OAUTH') {
    return typeof payload.error === 'string' && OAUTH_ERROR_CODES.has(payload.error)
      ? payload.error.toUpperCase() : null;
  }
  if (!isRecord(payload.error)) return null;
  if (typeof payload.error.status === 'string' && PUBLISHER_ERROR_STATUSES.has(payload.error.status)) {
    return payload.error.status;
  }
  const errors = Array.isArray(payload.error.errors) ? payload.error.errors : [];
  const reason = errors.find((item) => isRecord(item) && typeof item.reason === 'string'
    && PUBLISHER_ERROR_REASONS.has(item.reason));
  if (!isRecord(reason) || typeof reason.reason !== 'string') return null;
  return reason.reason.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
}

function googlePlayHttpError(stage: GooglePlayApiStage, status: number, raw: string): GooglePlayDeveloperApiError {
  const detail = safeGoogleErrorDetail(stage, raw);
  return new GooglePlayDeveloperApiError(`GOOGLE_PLAY_${stage}_HTTP_${status}${detail ? `_${detail}` : ''}`);
}

function googlePlayTransportError(stage: GooglePlayApiStage, error: unknown): GooglePlayDeveloperApiError {
  const name = error instanceof Error ? error.name : '';
  return new GooglePlayDeveloperApiError(`GOOGLE_PLAY_${stage}_${name === 'TimeoutError' || name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR'}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export interface GooglePlayServiceAccount {
  clientEmail: string;
  privateKey: string;
  privateKeyId: string;
}

export type GooglePlayDeveloperApiConfigurationIssue =
  | 'package_name_missing_or_mismatched'
  | 'service_account_secret_missing'
  | 'service_account_secret_too_large'
  | 'service_account_json_invalid'
  | 'service_account_fields_invalid'
  | 'private_key_format_invalid';

interface GooglePlayCredentialInspection {
  account: GooglePlayServiceAccount | null;
  issue: GooglePlayDeveloperApiConfigurationIssue | null;
}

function inspectGooglePlayServiceAccount(env: Env): GooglePlayCredentialInspection {
  if (env.GOOGLE_PLAY_PACKAGE_NAME?.trim() !== PLAY_PACKAGE_NAME) {
    return { account: null, issue: 'package_name_missing_or_mismatched' };
  }
  const raw = env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return { account: null, issue: 'service_account_secret_missing' };
  if (raw.length > 24_000) return { account: null, issue: 'service_account_secret_too_large' };
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { account: null, issue: 'service_account_json_invalid' }; }
  if (!isRecord(value) || value.type !== 'service_account'
    || typeof value.client_email !== 'string' || !GOOGLE_EMAIL.test(value.client_email)
    || typeof value.private_key_id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value.private_key_id)
    || typeof value.private_key !== 'string' || value.private_key.length > 16_000) {
    return { account: null, issue: 'service_account_fields_invalid' };
  }
  const keyBlock = value.private_key.match(/^-----BEGIN PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+)-----END PRIVATE KEY-----\s*$/);
  if (!keyBlock || keyBlock[1].replace(/\s/g, '').length < 300) {
    return { account: null, issue: 'private_key_format_invalid' };
  }
  return {
    account: { clientEmail: value.client_email, privateKey: value.private_key, privateKeyId: value.private_key_id },
    issue: null,
  };
}

function readGooglePlayServiceAccount(env: Env): GooglePlayServiceAccount | null {
  return inspectGooglePlayServiceAccount(env).account;
}

/** Safe, value-free diagnosis for the Super Admin readiness panel. */
export function googlePlayDeveloperApiConfigurationIssue(env: Env): GooglePlayDeveloperApiConfigurationIssue | null {
  return inspectGooglePlayServiceAccount(env).issue;
}

/** Server-side Google Play Developer API credentials. */
export function googlePlayDeveloperApiConfigured(env: Env): boolean {
  return googlePlayDeveloperApiConfigurationIssue(env) === null;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64Decode(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length > 16_384) return null;
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch { return null; }
}

async function readResponseText(response: Response, maximumBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) { await reader.cancel(); throw new RangeError('GOOGLE_RESPONSE_TOO_LARGE'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

async function googlePlayAccessToken(env: Env): Promise<string> {
  const account = readGooglePlayServiceAccount(env);
  if (!account) throw new GooglePlayDeveloperApiError('GOOGLE_PLAY_CREDENTIAL_NOT_CONFIGURED');
  const keyMatch = account.privateKey.match(/^-----BEGIN PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+)-----END PRIVATE KEY-----\s*$/);
  const der = keyMatch ? base64Decode(keyMatch[1].replace(/\s/g, '')) : null;
  if (!der || der.byteLength < 256) throw new GooglePlayDeveloperApiError('GOOGLE_PLAY_PRIVATE_KEY_INVALID');
  let privateKey: CryptoKey;
  try {
    privateKey = await crypto.subtle.importKey(
      'pkcs8', der,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  } catch { throw new GooglePlayDeveloperApiError('GOOGLE_PLAY_PRIVATE_KEY_INVALID'); }

  const issuedAt = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: account.privateKeyId })));
  const claims = base64UrlEncode(new TextEncoder().encode(JSON.stringify({
    iss: account.clientEmail,
    scope: PLAY_SCOPE,
    aud: OAUTH_TOKEN_URL,
    iat: issuedAt,
    exp: issuedAt + 3600,
  })));
  const signingInput = `${header}.${claims}`;
  let signature: ArrayBuffer;
  try { signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(signingInput)); }
  catch { throw new GooglePlayDeveloperApiError('GOOGLE_PLAY_JWT_SIGNING_FAILED'); }
  const assertion = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });
  let response: Response;
  try {
    response = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(8_000),
    });
  } catch (error) { throw googlePlayTransportError('OAUTH', error); }
  let raw: string;
  try { raw = await readResponseText(response, 8_192); }
  catch (error) {
    if (error instanceof RangeError) throw new GooglePlayDeveloperApiError('GOOGLE_PLAY_OAUTH_RESPONSE_TOO_LARGE');
    throw googlePlayTransportError('OAUTH', error);
  }
  if (!response.ok) throw googlePlayHttpError('OAUTH', response.status, raw);
  let result: unknown;
  try { result = JSON.parse(raw); } catch { throw new GooglePlayDeveloperApiError('GOOGLE_PLAY_OAUTH_INVALID_RESPONSE'); }
  if (!isRecord(result) || typeof result.access_token !== 'string'
    || result.access_token.length < 16 || result.access_token.length > 8192
    || result.token_type !== 'Bearer' || typeof result.expires_in !== 'number' || result.expires_in < 30) {
    throw new GooglePlayDeveloperApiError('GOOGLE_PLAY_OAUTH_INVALID_RESPONSE');
  }
  return result.access_token;
}

export interface GooglePlaySubscriptionLineItem {
  productId: string;
  basePlanId: string;
  expiryTime: string;
  prepaid: boolean;
  autoRenewing: boolean;
  offerId: string | null;
  latestOrderId: string | null;
}

export interface GooglePlaySubscription {
  subscriptionState: string;
  acknowledgementState: string;
  startTime: string | null;
  latestOrderId: string | null;
  obfuscatedExternalAccountId: string | null;
  testPurchase: boolean;
  lineItems: GooglePlaySubscriptionLineItem[];
}

const GOOGLE_SUBSCRIPTION_STATE = /^SUBSCRIPTION_STATE_[A-Z_]{1,48}$/;
const GOOGLE_ACK_STATE = /^ACKNOWLEDGEMENT_STATE_[A-Z_]{1,48}$/;
const GOOGLE_ORDER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$/;

/** Retains only fields required for ownership, product/base-plan, expiry, and acknowledgement checks. */
export function parseGooglePlaySubscription(value: unknown): GooglePlaySubscription | null {
  if (!isRecord(value) || typeof value.subscriptionState !== 'string'
    || !GOOGLE_SUBSCRIPTION_STATE.test(value.subscriptionState)
    || !Array.isArray(value.lineItems) || value.lineItems.length > 20) return null;
  const acknowledgementState = typeof value.acknowledgementState === 'string' && GOOGLE_ACK_STATE.test(value.acknowledgementState)
    ? value.acknowledgementState : 'ACKNOWLEDGEMENT_STATE_UNSPECIFIED';
  const accountIdentifiers = isRecord(value.externalAccountIdentifiers) ? value.externalAccountIdentifiers : null;
  const obfuscatedExternalAccountId = accountIdentifiers && typeof accountIdentifiers.obfuscatedExternalAccountId === 'string'
    && accountIdentifiers.obfuscatedExternalAccountId.length <= 64
    ? accountIdentifiers.obfuscatedExternalAccountId : null;
  const lineItems: GooglePlaySubscriptionLineItem[] = [];
  for (const rawItem of value.lineItems) {
    if (!isRecord(rawItem) || typeof rawItem.productId !== 'string' || !PLAY_PRODUCT_ID.test(rawItem.productId)
      || typeof rawItem.expiryTime !== 'string' || !Number.isFinite(Date.parse(rawItem.expiryTime))) continue;
    const offerDetails = isRecord(rawItem.offerDetails) ? rawItem.offerDetails : null;
    const basePlanId = offerDetails && typeof offerDetails.basePlanId === 'string' ? offerDetails.basePlanId : '';
    const rawOfferId = offerDetails?.offerId;
    if (!PLAY_BASE_PLAN_ID.test(basePlanId)
      || (rawOfferId !== undefined && rawOfferId !== null && rawOfferId !== ''
        && (typeof rawOfferId !== 'string' || !PLAY_PRODUCT_ID.test(rawOfferId)))) continue;
    const latestOrderIdValue = typeof rawItem.latestSuccessfulOrderId === 'string' ? rawItem.latestSuccessfulOrderId : value.latestOrderId;
    lineItems.push({
      productId: rawItem.productId,
      basePlanId,
      expiryTime: rawItem.expiryTime,
      prepaid: isRecord(rawItem.prepaidPlan) && !isRecord(rawItem.autoRenewingPlan),
      autoRenewing: isRecord(rawItem.autoRenewingPlan),
      offerId: typeof rawOfferId === 'string' && rawOfferId.length > 0 ? rawOfferId : null,
      latestOrderId: typeof latestOrderIdValue === 'string' && GOOGLE_ORDER_ID.test(latestOrderIdValue) ? latestOrderIdValue : null,
    });
  }
  return {
    subscriptionState: value.subscriptionState,
    acknowledgementState,
    startTime: typeof value.startTime === 'string' && Number.isFinite(Date.parse(value.startTime)) ? value.startTime : null,
    latestOrderId: typeof value.latestOrderId === 'string' && GOOGLE_ORDER_ID.test(value.latestOrderId) ? value.latestOrderId : null,
    obfuscatedExternalAccountId,
    // Retain only the presence of Google's test-purchase marker for diagnosis; it never bypasses validation.
    testPurchase: isRecord(value.testPurchase),
    lineItems,
  };
}

export async function getGooglePlaySubscription(env: Env, purchaseToken: string): Promise<GooglePlaySubscription | null> {
  if (!PLAY_TOKEN.test(purchaseToken) || !googlePlayDeveloperApiConfigured(env)) throw new Error('GOOGLE_PLAY_NOT_CONFIGURED');
  const accessToken = await googlePlayAccessToken(env);
  const url = `${ANDROID_PUBLISHER_ORIGIN}/androidpublisher/v3/applications/${encodeURIComponent(PLAY_PACKAGE_NAME)}`
    + `/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8_000),
    });
  } catch (error) { throw googlePlayTransportError('PUBLISHER', error); }
  if (response.status === 404) return null;
  let raw: string;
  try { raw = await readResponseText(response, 32_768); }
  catch (error) {
    if (error instanceof RangeError) throw new GooglePlayDeveloperApiError('GOOGLE_PLAY_PUBLISHER_RESPONSE_TOO_LARGE');
    throw googlePlayTransportError('PUBLISHER', error);
  }
  if (!response.ok) throw googlePlayHttpError('PUBLISHER', response.status, raw);
  let result: unknown;
  try { result = JSON.parse(raw); } catch { throw new GooglePlayDeveloperApiError('GOOGLE_PLAY_PUBLISHER_INVALID_RESPONSE'); }
  const subscription = parseGooglePlaySubscription(result);
  if (!subscription) throw new GooglePlayDeveloperApiError('GOOGLE_PLAY_PUBLISHER_INVALID_RESPONSE');
  return subscription;
}

export async function acknowledgeGooglePlaySubscription(env: Env, productId: string, purchaseToken: string): Promise<void> {
  if (!PLAY_PRODUCT_ID.test(productId) || !PLAY_TOKEN.test(purchaseToken) || !googlePlayDeveloperApiConfigured(env)) {
    throw new Error('GOOGLE_PLAY_NOT_CONFIGURED');
  }
  const accessToken = await googlePlayAccessToken(env);
  const url = `${ANDROID_PUBLISHER_ORIGIN}/androidpublisher/v3/applications/${encodeURIComponent(PLAY_PACKAGE_NAME)}`
    + `/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    // A concurrent app/plugin acknowledgement is safe only after Google confirms the purchase on a later lookup.
    throw new Error('GOOGLE_PLAY_ACKNOWLEDGEMENT_FAILED');
  }
}

export const googlePlayValidation = {
  packageName: PLAY_PACKAGE_NAME,
  accountIdPattern: ACCOUNT_ID,
  productIdPattern: PLAY_PRODUCT_ID,
  basePlanIdPattern: PLAY_BASE_PLAN_ID,
  purchaseTokenPattern: PLAY_TOKEN,
};
