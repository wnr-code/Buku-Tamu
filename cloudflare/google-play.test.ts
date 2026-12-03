import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from './env';
import {
  getGooglePlaySubscription, googlePlayDeveloperApiConfigured, googlePlayRtdnConfigured,
  googlePlayRuntimeConfigured, parseGooglePlayRtdn, parseGooglePlaySubscription,
  verifyGooglePlayRtdnAuthorization,
} from './google-play';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const rtdnAudience = 'https://api.example.com/api/webhooks/google-play';
const pushEmail = 'bukutamu-rtdn@example.iam.gserviceaccount.com';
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
  const kv = { get: vi.fn(async () => null), put: vi.fn(async () => undefined) } as unknown as KVNamespace;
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
    GOOGLE_PLAY_RTDN_AUDIENCE: rtdnAudience,
    GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL: pushEmail,
    GOOGLE_PLAY_CONFIG_VERIFIED: 'verified',
    RATE_LIMIT: kv,
    APP_CONFIG: kv,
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

describe('Google Play server verification', () => {
  it('keeps the operator readiness gate while allowing Developer API checkout without optional RTDN', () => {
    const env = environment();
    expect(googlePlayDeveloperApiConfigured(env)).toBe(true);
    expect(googlePlayRtdnConfigured(env)).toBe(true);
    expect(googlePlayRuntimeConfigured(env)).toBe(true);
    delete env.GOOGLE_PLAY_RTDN_AUDIENCE;
    delete env.GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL;
    expect(googlePlayRtdnConfigured(env)).toBe(false);
    expect(googlePlayDeveloperApiConfigured(env)).toBe(true);
    expect(googlePlayRuntimeConfigured(env)).toBe(true);
    delete env.GOOGLE_PLAY_CONFIG_VERIFIED;
    expect(googlePlayDeveloperApiConfigured(env)).toBe(true);
    expect(googlePlayRuntimeConfigured(env)).toBe(false);
    env.GOOGLE_PLAY_CONFIG_VERIFIED = 'verified';
    env.GOOGLE_PLAY_PACKAGE_NAME = 'id.other.app';
    expect(googlePlayRuntimeConfigured(env)).toBe(false);
  });

  it('extracts only the verified subscription, prepaid-plan, account, and expiry facts', () => {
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
      lineItems: [{
        productId: 'starter', basePlanId: 'prepaid-2m', expiryTime: '2027-02-01T10:00:00Z',
        prepaid: true, autoRenewing: false, offerId: null, latestOrderId: 'GPA.1234-5678-9012-34567',
      }],
    });
    expect(JSON.stringify(subscription)).not.toContain('discarded-profile');
    const promo = parseGooglePlaySubscription({
      subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', lineItems: [{
        productId: 'starter', expiryTime: '2027-02-01T10:00:00Z',
        offerDetails: { basePlanId: 'prepaid-2m', offerId: 'intro-30-days' }, prepaidPlan: {},
      }],
    });
    expect(promo?.lineItems[0].offerId).toBe('intro-30-days');
    const basePlan = parseGooglePlaySubscription({
      subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', lineItems: [{
        productId: 'starter', expiryTime: '2027-02-01T10:00:00Z',
        offerDetails: { basePlanId: 'prepaid-2m', offerId: '' }, prepaidPlan: {},
      }],
    });
    expect(basePlan?.lineItems[0].offerId).toBeNull();
    expect(parseGooglePlaySubscription({ subscriptionState: 'ACTIVE', lineItems: [] })).toBeNull();
    expect(parseGooglePlaySubscription({ subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', lineItems: 'bad' })).toBeNull();
  });

  it('verifies purchases through Developer API without checkout acknowledgement or RTDN configuration', async () => {
    const env = environment();
    delete env.GOOGLE_PLAY_CONFIG_VERIFIED;
    delete env.GOOGLE_PLAY_RTDN_AUDIENCE;
    delete env.GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL;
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
        const verified = await crypto.subtle.verify(
          'RSASSA-PKCS1-v1_5', publicKey, decodeBase64Url(signature), new TextEncoder().encode(`${header}.${claims}`),
        );
        expect(verified).toBe(true);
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

  it('decodes only a bounded Pub/Sub RTDN envelope and ignores unrelated event fields', () => {
    const event = {
      version: '1.0', packageName: 'id.bukutamu.app', eventTimeMillis: '1796205600000',
      subscriptionNotification: { version: '1.0', notificationType: 4, purchaseToken: 'purchase-token-for-rtdn-test-001', subscriptionId: 'starter' },
      developerPayload: 'discarded',
    };
    const data = base64(new TextEncoder().encode(JSON.stringify(event)));
    const parsed = parseGooglePlayRtdn(JSON.stringify({ message: { messageId: 'msg_test_1', data }, subscription: 'projects/example/subscriptions/test' }));
    expect(parsed).toEqual({
      packageName: 'id.bukutamu.app', testNotification: false, subscriptionId: 'starter',
      purchaseToken: 'purchase-token-for-rtdn-test-001', notificationType: 4, messageId: 'msg_test_1',
    });
    const testNotification = { packageName: 'id.bukutamu.app', testNotification: { version: '1.0' } };
    expect(parseGooglePlayRtdn(JSON.stringify({ message: { data: base64(new TextEncoder().encode(JSON.stringify(testNotification))) } })))
      .toMatchObject({ testNotification: true, purchaseToken: null });
    expect(parseGooglePlayRtdn('not json')).toBeNull();
    expect(parseGooglePlayRtdn(JSON.stringify({ message: { data: 'a'.repeat(12_001) } }))).toBeNull();
  });

  it('continues authenticating existing Pub/Sub RTDN after the new-checkout readiness acknowledgement is withdrawn', async () => {
    const env = environment();
    delete env.GOOGLE_PLAY_CONFIG_VERIFIED;
    const kid = `rtdn-test-${Date.now()}`;
    const now = Math.floor(Date.now() / 1000);
    const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
    const claims = base64Url(JSON.stringify({
      iss: 'https://accounts.google.com', aud: rtdnAudience, email: pushEmail, email_verified: true,
      iat: now, exp: now + 300,
    }));
    const unsigned = `${header}.${claims}`;
    const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, new TextEncoder().encode(unsigned)));
    const jwt = `${unsigned}.${base64Url(signature)}`;
    const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
    vi.mocked(fetch).mockResolvedValue(json({ keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }] }, 200, { 'Cache-Control': 'public, max-age=300' }));

    await expect(verifyGooglePlayRtdnAuthorization(env, `Bearer ${jwt}`)).resolves.toBe(true);
    const tampered = `${header}.${claims}.${base64Url(new Uint8Array(256))}`;
    await expect(verifyGooglePlayRtdnAuthorization(env, `Bearer ${tampered}`)).resolves.toBe(false);
    const requestsBeforeWrongAudience = vi.mocked(fetch).mock.calls.length;
    const wrongClaims = base64Url(JSON.stringify({
      iss: 'https://accounts.google.com', aud: 'https://attacker.example/', email: pushEmail,
      email_verified: true, iat: now, exp: now + 300,
    }));
    const wrongUnsigned = `${header}.${wrongClaims}`;
    const wrongSignature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, new TextEncoder().encode(wrongUnsigned)));
    await expect(verifyGooglePlayRtdnAuthorization(env, `Bearer ${wrongUnsigned}.${base64Url(wrongSignature)}`)).resolves.toBe(false);
    expect(vi.mocked(fetch).mock.calls.length).toBe(requestsBeforeWrongAudience);

    const rotated = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true, ['sign', 'verify'],
    );
    const rotatedKid = `rtdn-rotated-${Date.now()}`;
    const rotatedHeader = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: rotatedKid }));
    const rotatedUnsigned = `${rotatedHeader}.${claims}`;
    const rotatedSignature = new Uint8Array(await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5', rotated.privateKey, new TextEncoder().encode(rotatedUnsigned),
    ));
    const rotatedJwk = await crypto.subtle.exportKey('jwk', rotated.publicKey);
    vi.mocked(fetch).mockResolvedValue(json({ keys: [{ ...rotatedJwk, kid: rotatedKid, alg: 'RS256', use: 'sig' }] }, 200, {
      'Cache-Control': 'public, max-age=300',
    }));
    await expect(verifyGooglePlayRtdnAuthorization(env,
      `Bearer ${rotatedUnsigned}.${base64Url(rotatedSignature)}`)).resolves.toBe(true);
    expect(vi.mocked(fetch).mock.calls).toHaveLength(2);
  });
});
