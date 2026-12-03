import type { Env } from './env';

const PLAY_PACKAGE_NAME = 'id.bukutamu.app';
const PLAY_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ANDROID_PUBLISHER_ORIGIN = 'https://androidpublisher.googleapis.com';
const GOOGLE_OIDC_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const PLAY_TOKEN = /^[A-Za-z0-9._~+/=-]{20,4096}$/;
const PLAY_PRODUCT_ID = /^[A-Za-z0-9._-]{1,100}$/;
const PLAY_BASE_PLAN_ID = /^[A-Za-z0-9._-]{1,100}$/;
const GOOGLE_EMAIL = /^[A-Za-z0-9._%+-]{1,200}@[A-Za-z0-9.-]{1,200}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export interface GooglePlayServiceAccount {
  clientEmail: string;
  privateKey: string;
  privateKeyId: string;
}

function readGooglePlayServiceAccount(env: Env): GooglePlayServiceAccount | null {
  if (env.GOOGLE_PLAY_PACKAGE_NAME?.trim() !== PLAY_PACKAGE_NAME) return null;
  const raw = env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw || raw.length > 24_000) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  if (!isRecord(value) || value.type !== 'service_account'
    || typeof value.client_email !== 'string' || !GOOGLE_EMAIL.test(value.client_email)
    || typeof value.private_key_id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value.private_key_id)
    || typeof value.private_key !== 'string' || value.private_key.length > 16_000) return null;
  const keyBlock = value.private_key.match(/^-----BEGIN PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+)-----END PRIVATE KEY-----\s*$/);
  if (!keyBlock || keyBlock[1].replace(/\s/g, '').length < 300) return null;
  return { clientEmail: value.client_email, privateKey: value.private_key, privateKeyId: value.private_key_id };
}

function validRtdnAudience(value: string | undefined): value is string {
  if (!value || value.length > 512) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
      && url.pathname === '/api/webhooks/google-play';
  } catch { return false; }
}

function validRtdnServiceAccount(value: string | undefined): value is string {
  return Boolean(value && GOOGLE_EMAIL.test(value));
}

/** Server credentials for Google Play Developer API verification. RTDN is configured separately and is optional. */
export function googlePlayDeveloperApiConfigured(env: Env): boolean {
  return Boolean(readGooglePlayServiceAccount(env));
}

/** Optional authenticated Pub/Sub push is available only when its OIDC identity is fully configured. */
export function googlePlayRtdnConfigured(env: Env): boolean {
  return googlePlayDeveloperApiConfigured(env)
    && validRtdnAudience(env.GOOGLE_PLAY_RTDN_AUDIENCE?.trim())
    && validRtdnServiceAccount(env.GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL?.trim());
}

/** Checkout requires verified Developer API credentials and operator acknowledgement, never RTDN. */
export function googlePlayRuntimeConfigured(env: Env): boolean {
  return googlePlayDeveloperApiConfigured(env) && env.GOOGLE_PLAY_CONFIG_VERIFIED === 'verified';
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length > 16_384) return null;
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch { return null; }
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
  if (!account || !googlePlayDeveloperApiConfigured(env)) throw new Error('GOOGLE_PLAY_NOT_CONFIGURED');
  const keyMatch = account.privateKey.match(/^-----BEGIN PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+)-----END PRIVATE KEY-----\s*$/);
  const der = keyMatch ? base64Decode(keyMatch[1].replace(/\s/g, '')) : null;
  if (!der || der.byteLength < 256) throw new Error('GOOGLE_PLAY_INVALID_SERVICE_ACCOUNT');
  let privateKey: CryptoKey;
  try {
    privateKey = await crypto.subtle.importKey(
      'pkcs8', der,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
  } catch { throw new Error('GOOGLE_PLAY_INVALID_SERVICE_ACCOUNT'); }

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
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(signingInput));
  const assertion = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });
  const response = await fetch(OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(8_000),
  });
  const raw = await readResponseText(response, 8_192);
  if (!response.ok) throw new Error('GOOGLE_PLAY_AUTH_FAILED');
  let result: unknown;
  try { result = JSON.parse(raw); } catch { throw new Error('GOOGLE_PLAY_INVALID_AUTH_RESPONSE'); }
  if (!isRecord(result) || typeof result.access_token !== 'string'
    || result.access_token.length < 16 || result.access_token.length > 8192
    || result.token_type !== 'Bearer' || typeof result.expires_in !== 'number' || result.expires_in < 30) {
    throw new Error('GOOGLE_PLAY_INVALID_AUTH_RESPONSE');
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
    lineItems,
  };
}

export async function getGooglePlaySubscription(env: Env, purchaseToken: string): Promise<GooglePlaySubscription | null> {
  if (!PLAY_TOKEN.test(purchaseToken) || !googlePlayDeveloperApiConfigured(env)) throw new Error('GOOGLE_PLAY_NOT_CONFIGURED');
  const accessToken = await googlePlayAccessToken(env);
  const url = `${ANDROID_PUBLISHER_ORIGIN}/androidpublisher/v3/applications/${encodeURIComponent(PLAY_PACKAGE_NAME)}`
    + `/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(8_000),
  });
  const raw = await readResponseText(response, 32_768);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('GOOGLE_PLAY_PURCHASE_LOOKUP_FAILED');
  let result: unknown;
  try { result = JSON.parse(raw); } catch { throw new Error('GOOGLE_PLAY_INVALID_PURCHASE_RESPONSE'); }
  const subscription = parseGooglePlaySubscription(result);
  if (!subscription) throw new Error('GOOGLE_PLAY_INVALID_PURCHASE_RESPONSE');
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

export interface GooglePlayRtdnNotification {
  packageName: string;
  testNotification: boolean;
  subscriptionId: string | null;
  purchaseToken: string | null;
  notificationType: number | null;
  messageId: string | null;
}

/** Decode the Pub/Sub envelope while discarding all unneeded event fields. */
export function parseGooglePlayRtdn(raw: string): GooglePlayRtdnNotification | null {
  if (!raw || new TextEncoder().encode(raw).byteLength > 16_384) return null;
  let envelope: unknown;
  try { envelope = JSON.parse(raw); } catch { return null; }
  if (!isRecord(envelope) || !isRecord(envelope.message) || typeof envelope.message.data !== 'string'
    || envelope.message.data.length > 12_000) return null;
  const encoded = envelope.message.data.replace(/-/g, '+').replace(/_/g, '/');
  const decoded = base64Decode(encoded);
  if (!decoded || decoded.byteLength > 8_192) return null;
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder().decode(decoded)); } catch { return null; }
  if (!isRecord(payload) || typeof payload.packageName !== 'string'
    || !/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/.test(payload.packageName)) return null;
  const messageId = typeof envelope.message.messageId === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(envelope.message.messageId)
    ? envelope.message.messageId : null;
  if (isRecord(payload.testNotification)) {
    return { packageName: payload.packageName, testNotification: true, subscriptionId: null, purchaseToken: null, notificationType: null, messageId };
  }
  const notification = isRecord(payload.subscriptionNotification) ? payload.subscriptionNotification : null;
  if (!notification || typeof notification.subscriptionId !== 'string' || !PLAY_PRODUCT_ID.test(notification.subscriptionId)
    || typeof notification.purchaseToken !== 'string' || !PLAY_TOKEN.test(notification.purchaseToken)
    || typeof notification.notificationType !== 'number' || !Number.isInteger(notification.notificationType)
    || notification.notificationType < 1 || notification.notificationType > 13) return null;
  return {
    packageName: payload.packageName,
    testNotification: false,
    subscriptionId: notification.subscriptionId,
    purchaseToken: notification.purchaseToken,
    notificationType: notification.notificationType,
    messageId,
  };
}

interface GoogleJwk extends JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

let googleJwksCache: { expiresAt: number; keys: GoogleJwk[] } | null = null;
let lastGoogleJwksForcedRefreshAt = 0;

async function loadGoogleOidcKeys(forceRefresh = false): Promise<GoogleJwk[]> {
  if (!forceRefresh && googleJwksCache && googleJwksCache.expiresAt > Date.now()) return googleJwksCache.keys;
  const response = await fetch(GOOGLE_OIDC_CERTS_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(6_000),
  });
  const raw = await readResponseText(response, 24_576);
  if (!response.ok) throw new Error('GOOGLE_PLAY_RTDN_KEYS_UNAVAILABLE');
  let result: unknown;
  try { result = JSON.parse(raw); } catch { throw new Error('GOOGLE_PLAY_RTDN_KEYS_INVALID'); }
  if (!isRecord(result) || !Array.isArray(result.keys) || result.keys.length > 32) throw new Error('GOOGLE_PLAY_RTDN_KEYS_INVALID');
  const keys = result.keys.filter((item): item is GoogleJwk => isRecord(item)
    && item.kty === 'RSA' && typeof item.kid === 'string' && item.kid.length <= 256
    && (item.alg === undefined || item.alg === 'RS256') && (item.use === undefined || item.use === 'sig')
    && typeof item.n === 'string' && typeof item.e === 'string');
  if (!keys.length) throw new Error('GOOGLE_PLAY_RTDN_KEYS_INVALID');
  const cacheControl = response.headers.get('Cache-Control') || '';
  const maxAgeMatch = cacheControl.match(/(?:^|,)\s*max-age=(\d+)/i);
  const maxAge = maxAgeMatch ? Number(maxAgeMatch[1]) : 300;
  googleJwksCache = { keys, expiresAt: Date.now() + Math.min(Math.max(maxAge, 30), 3600) * 1000 };
  return keys;
}

/** Verify Pub/Sub push OIDC tokens against Google's signing keys, audience, and configured service identity. */
export async function verifyGooglePlayRtdnAuthorization(env: Env, authorizationHeader: string | null): Promise<boolean> {
  if (!googlePlayRtdnConfigured(env)) return false;
  const match = authorizationHeader?.match(/^Bearer ([A-Za-z0-9._-]{1,8192})$/);
  if (!match) return false;
  const parts = match[1].split('.');
  if (parts.length !== 3) return false;
  const headerBytes = base64UrlDecode(parts[0]);
  const claimsBytes = base64UrlDecode(parts[1]);
  const signature = base64UrlDecode(parts[2]);
  if (!headerBytes || !claimsBytes || !signature) return false;
  let header: unknown;
  let claims: unknown;
  try {
    header = JSON.parse(new TextDecoder().decode(headerBytes));
    claims = JSON.parse(new TextDecoder().decode(claimsBytes));
  } catch { return false; }
  if (!isRecord(header) || header.alg !== 'RS256' || typeof header.kid !== 'string' || !isRecord(claims)) return false;
  const issuer = claims.iss;
  const audience = claims.aud;
  const email = claims.email;
  const now = Math.floor(Date.now() / 1000);
  const audiences = typeof audience === 'string' ? [audience] : Array.isArray(audience) ? audience : [];
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(String(issuer))
    || !audiences.includes(env.GOOGLE_PLAY_RTDN_AUDIENCE)
    || email !== env.GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL
    || claims.email_verified !== true
    || typeof claims.exp !== 'number' || claims.exp <= now || claims.exp > now + 3600
    || typeof claims.iat !== 'number' || claims.iat > now + 300 || claims.iat < now - 3600
    || (typeof claims.nbf === 'number' && claims.nbf > now + 300)) return false;
  let keys: GoogleJwk[];
  try { keys = await loadGoogleOidcKeys(); } catch { return false; }
  let jwk = keys.find((key) => key.kid === header.kid && key.alg !== 'ES256');
  if (!jwk && Date.now() - lastGoogleJwksForcedRefreshAt >= 30_000) {
    lastGoogleJwksForcedRefreshAt = Date.now();
    try { keys = await loadGoogleOidcKeys(true); } catch { return false; }
    jwk = keys.find((key) => key.kid === header.kid && key.alg !== 'ES256');
  }
  if (!jwk) return false;
  try {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch { return false; }
}

export const googlePlayValidation = {
  packageName: PLAY_PACKAGE_NAME,
  accountIdPattern: ACCOUNT_ID,
  productIdPattern: PLAY_PRODUCT_ID,
  basePlanIdPattern: PLAY_BASE_PLAN_ID,
  purchaseTokenPattern: PLAY_TOKEN,
};
