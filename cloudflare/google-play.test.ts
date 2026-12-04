import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from './env';
import {
  acknowledgeGooglePlaySubscription, getGooglePlaySubscription, googlePlayDeveloperApiConfigured,
  googlePlayDeveloperApiConfigurationIssue, parseGooglePlaySubscription,
} from './google-play';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
let keyPair: CryptoKeyPair;
let privateKeyPem = '';

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

function base64Url(value: string | Uint8Array): string {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  return base64(bytes).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function decodeBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function environment(): Env {
  return {
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role',
    GOOGLE_PLAY_PACKAGE_NAME: 'id.bukutamu.app',
    GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({
      type: 'service_account',
      client_email: 'bukutamu-publisher@example.iam.gserviceaccount.com',
      private_key_id: 'unit-test-key-id',
      private_key: privateKeyPem,
    }),
    RATE_LIMIT: {} as KVNamespace,
    APP_CONFIG: {} as KVNamespace,
    BukuTamu: {} as R2Bucket,
  };
}

beforeAll(async () => {
  keyPair = await crypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256',
  }, true, ['sign', 'verify']);
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  privateKeyPem = `-----BEGIN PRIVATE KEY-----\n${base64(new Uint8Array(pkcs8))}\n-----END PRIVATE KEY-----\n`;
});

beforeEach(() => vi.stubGlobal('fetch', vi.fn()));

describe('Google Play Developer API verification', () => {
  it('requires a structurally valid service account and matching application package', () => {
    const env = environment();
    expect(googlePlayDeveloperApiConfigured(env)).toBe(true);
    expect(googlePlayDeveloperApiConfigurationIssue(env)).toBeNull();
    env.GOOGLE_PLAY_PACKAGE_NAME = 'id.other.app';
    expect(googlePlayDeveloperApiConfigured(env)).toBe(false);
    expect(googlePlayDeveloperApiConfigurationIssue(env)).toBe('package_name_missing_or_mismatched');
    env.GOOGLE_PLAY_PACKAGE_NAME = 'id.bukutamu.app';
    delete env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    expect(googlePlayDeveloperApiConfigured(env)).toBe(false);
    expect(googlePlayDeveloperApiConfigurationIssue(env)).toBe('service_account_secret_missing');
  });

  it('returns a redacted reason for unreadable service-account bindings', () => {
    const env = environment();
    env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = '{';
    expect(googlePlayDeveloperApiConfigurationIssue(env)).toBe('service_account_json_invalid');
    env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = JSON.stringify({ type: 'service_account' });
    expect(googlePlayDeveloperApiConfigurationIssue(env)).toBe('service_account_fields_invalid');
    env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = JSON.stringify({
      type: 'service_account', client_email: 'bukutamu-publisher@example.iam.gserviceaccount.com',
      private_key_id: 'unit-test-key-id', private_key: 'not-a-private-key',
    });
    const issue = googlePlayDeveloperApiConfigurationIssue(env);
    expect(issue).toBe('private_key_format_invalid');
    expect(issue).not.toContain('not-a-private-key');
  });

  it('extracts only the verified prepaid plan, account, expiry, and acknowledgement facts', () => {
    const subscription = parseGooglePlaySubscription({
      subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
      acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
      startTime: '2026-12-01T10:00:00Z',
      latestOrderId: 'GPA.1234-5678-9012-34567',
      externalAccountIdentifiers: { obfuscatedExternalAccountId: 'ab'.repeat(16), obfuscatedExternalProfileId: 'discarded-profile' },
      lineItems: [{
        productId: 'starter', expiryTime: '2027-02-01T10:00:00Z',
        offerDetails: { basePlanId: 'prepaid-2m', offerId: null }, prepaidPlan: { allowExtendAfterTime: '2027-02-01T10:00:00Z' },
        latestSuccessfulOrderId: 'GPA.1234-5678-9012-34567',
      }],
      testPurchase: { testPurchase: true },
    });
    expect(subscription).toEqual({
      subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
      acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
      startTime: '2026-12-01T10:00:00Z',
      latestOrderId: 'GPA.1234-5678-9012-34567',
      obfuscatedExternalAccountId: 'ab'.repeat(16),
      testPurchase: true,
      lineItems: [{
        productId: 'starter', basePlanId: 'prepaid-2m', expiryTime: '2027-02-01T10:00:00Z',
        prepaid: true, autoRenewing: false, offerId: null, latestOrderId: 'GPA.1234-5678-9012-34567',
      }],
    });
    expect(JSON.stringify(subscription)).not.toContain('discarded-profile');
    const nonTestPurchase = parseGooglePlaySubscription({
      subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', lineItems: [{
        productId: 'starter', expiryTime: '2027-02-01T10:00:00Z',
        offerDetails: { basePlanId: 'prepaid-2m', offerId: 'intro-30-days' }, prepaidPlan: {},
      }],
    });
    expect(nonTestPurchase?.lineItems[0].offerId).toBe('intro-30-days');
    expect(nonTestPurchase?.testPurchase).toBe(false);
    expect(parseGooglePlaySubscription({ subscriptionState: 'ACTIVE', lineItems: [] })).toBeNull();
    expect(parseGooglePlaySubscription({ subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', lineItems: 'bad' })).toBeNull();
  });

  it('authenticates with the service account and reads the exact package purchase token through subscriptionsv2.get', async () => {
    const env = environment();
    const token = 'purchase-token-for-google-play-unit-test-001';
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      if (url === 'https://oauth2.googleapis.com/token') {
        const form = new URLSearchParams(String(init?.body));
        expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
        const assertion = form.get('assertion')!;
        const [header, claims, signature] = assertion.split('.');
        expect(JSON.parse(new TextDecoder().decode(decodeBase64Url(header)))).toMatchObject({ alg: 'RS256', kid: 'unit-test-key-id' });
        const parsedClaims = JSON.parse(new TextDecoder().decode(decodeBase64Url(claims))) as Record<string, unknown>;
        expect(parsedClaims).toMatchObject({
          iss: 'bukutamu-publisher@example.iam.gserviceaccount.com',
          scope: 'https://www.googleapis.com/auth/androidpublisher',
          aud: 'https://oauth2.googleapis.com/token',
        });
        const publicKey = await crypto.subtle.importKey(
          'spki', await crypto.subtle.exportKey('spki', keyPair.publicKey),
          { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
        );
        expect(await crypto.subtle.verify(
          'RSASSA-PKCS1-v1_5', publicKey, decodeBase64Url(signature), new TextEncoder().encode(`${header}.${claims}`),
        )).toBe(true);
        return json({ access_token: 'google-access-token-for-tests', token_type: 'Bearer', expires_in: 3600 });
      }
      if (url.includes('/purchases/subscriptionsv2/tokens/')) {
        expect(url).toContain(encodeURIComponent(token));
        expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer google-access-token-for-tests');
        return json({
          subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
          startTime: '2026-12-01T10:00:00Z',
          externalAccountIdentifiers: { obfuscatedExternalAccountId: 'ab'.repeat(16) },
          lineItems: [{ productId: 'starter', expiryTime: '2027-02-01T10:00:00Z', offerDetails: { basePlanId: 'prepaid-2m' }, prepaidPlan: {} }],
        });
      }
      throw new Error(`Unexpected ${url}`);
    });

    const result = await getGooglePlaySubscription(env, token);
    expect(result?.lineItems[0]).toMatchObject({ productId: 'starter', basePlanId: 'prepaid-2m', prepaid: true });
    expect(calls.map((call) => call.url)).toEqual([
      'https://oauth2.googleapis.com/token',
      expect.stringContaining('https://androidpublisher.googleapis.com/androidpublisher/v3/applications/id.bukutamu.app/purchases/subscriptionsv2/tokens/'),
    ]);
  });

  it('returns not found for missing tokens and fails closed when Google is unavailable', async () => {
    const env = environment();
    vi.mocked(fetch).mockImplementation(async (input) => String(input) === 'https://oauth2.googleapis.com/token'
      ? json({ access_token: 'google-access-token-for-tests', token_type: 'Bearer', expires_in: 3600 })
      : new Response(null, { status: 404 }));
    await expect(getGooglePlaySubscription(env, 'purchase-token-for-google-play-unit-test-002')).resolves.toBeNull();
    vi.mocked(fetch).mockImplementation(async (input) => String(input) === 'https://oauth2.googleapis.com/token'
      ? json({ access_token: 'google-access-token-for-tests', token_type: 'Bearer', expires_in: 3600 })
      : json({ error: 'unavailable' }, 503));
    await expect(getGooglePlaySubscription(env, 'purchase-token-for-google-play-unit-test-003'))
      .rejects.toThrow('GOOGLE_PLAY_PUBLISHER_HTTP_503');
  });

  it('classifies safe OAuth and Android Publisher failure codes without retaining upstream descriptions', async () => {
    const env = environment();
    const privateDetail = 'do-not-log-this-service-account-or-purchase-token';
    vi.mocked(fetch).mockImplementation(async (input) => String(input) === 'https://oauth2.googleapis.com/token'
      ? json({ error: 'invalid_grant', error_description: privateDetail }, 400)
      : json({}));
    let authFailure: unknown;
    try { await getGooglePlaySubscription(env, 'purchase-token-for-google-play-unit-test-005'); }
    catch (error) { authFailure = error; }
    expect(authFailure).toMatchObject({ code: 'GOOGLE_PLAY_OAUTH_HTTP_400_INVALID_GRANT' });
    expect(String(authFailure)).not.toContain(privateDetail);

    vi.mocked(fetch).mockImplementation(async (input) => String(input) === 'https://oauth2.googleapis.com/token'
      ? json({ access_token: 'google-access-token-for-tests', token_type: 'Bearer', expires_in: 3600 })
      : json({ error: { code: 403, status: 'PERMISSION_DENIED', message: privateDetail } }, 403));
    let publisherFailure: unknown;
    try { await getGooglePlaySubscription(env, 'purchase-token-for-google-play-unit-test-006'); }
    catch (error) { publisherFailure = error; }
    expect(publisherFailure).toMatchObject({ code: 'GOOGLE_PLAY_PUBLISHER_HTTP_403_PERMISSION_DENIED' });
    expect(String(publisherFailure)).not.toContain(privateDetail);
  });

  it('classifies network failures without exposing exception messages', async () => {
    const env = environment();
    const networkError = Object.assign(new Error('do-not-log-secret-or-token'), { name: 'TimeoutError' });
    vi.mocked(fetch).mockRejectedValue(networkError);
    await expect(getGooglePlaySubscription(env, 'purchase-token-for-google-play-unit-test-007'))
      .rejects.toThrow('GOOGLE_PLAY_OAUTH_TIMEOUT');
  });

  it('acknowledges only through the server-side subscription endpoint', async () => {
    const env = environment();
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      requests.push({ url, init });
      return url === 'https://oauth2.googleapis.com/token'
        ? json({ access_token: 'google-access-token-for-tests', token_type: 'Bearer', expires_in: 3600 })
        : new Response(null, { status: 204 });
    });
    await acknowledgeGooglePlaySubscription(env, 'starter', 'purchase-token-for-google-play-unit-test-004');
    expect(requests[1].url).toContain('/purchases/subscriptions/starter/tokens/');
    expect(requests[1].url).toContain(':acknowledge');
    expect(requests[1].init?.method).toBe('POST');
    expect(new Headers(requests[1].init?.headers).get('Authorization')).toBe('Bearer google-access-token-for-tests');
  });
});
