import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from './worker';
import type { Env } from './env';

const userId = '10000000-0000-4000-8000-000000000001';
const eventId = '20000000-0000-4000-8000-000000000002';
const guestId = '30000000-0000-4000-8000-000000000003';
const idempotencyKey = '40000000-0000-4000-8000-000000000004';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function environment(): Env {
  const kv = { get: vi.fn(async () => null), put: vi.fn(async () => undefined) } as unknown as KVNamespace;
  return {
    SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-service-placeholder',
    ALLOWED_ORIGINS: 'http://localhost:5173', RATE_LIMIT: kv, APP_CONFIG: kv,
    BukuTamu: { put: vi.fn(async () => ({})), get: vi.fn(), delete: vi.fn(), list: vi.fn() } as unknown as R2Bucket,
  };
}

let googlePlayPrivateKeyPem = '';
function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

beforeAll(async () => {
  const keys = await crypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256',
  }, true, ['sign', 'verify']);
  googlePlayPrivateKeyPem = `-----BEGIN PRIVATE KEY-----\n${base64(new Uint8Array(await crypto.subtle.exportKey('pkcs8', keys.privateKey)))}\n-----END PRIVATE KEY-----\n`;
});
beforeEach(() => { vi.stubGlobal('fetch', vi.fn()); });

function configuredGooglePlayEnvironment(): Env {
  return {
    ...environment(),
    GOOGLE_PLAY_PACKAGE_NAME: 'id.bukutamu.app',
    GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: JSON.stringify({
      type: 'service_account', client_email: 'bukutamu-publisher@example.iam.gserviceaccount.com',
      private_key_id: 'unit-test-key-id', private_key: googlePlayPrivateKeyPem,
    }),
  };
}

describe('authenticated Worker contracts', () => {
  it('serves the server-owned catalog with Google Play as the only payment option', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/rest/v1/rpc/list_billing_products')) return json([
        { product_code: 'free', display_name: 'Free', price_idr: 0, currency: 'IDR', guest_limit: 50, duration_months: null, google_play_product_id: null, google_play_base_plan_id: null },
        { product_code: 'starter', display_name: 'Starter', price_idr: 19000, currency: 'IDR', guest_limit: 200, duration_months: 2, google_play_product_id: 'starter', google_play_base_plan_id: 'prepaid-2m' },
        { product_code: 'basic', display_name: 'Basic', price_idr: 29000, currency: 'IDR', guest_limit: 350, duration_months: 2, google_play_product_id: 'basic', google_play_base_plan_id: 'prepaid-2m' },
        { product_code: 'standard', display_name: 'Standard', price_idr: 49000, currency: 'IDR', guest_limit: 850, duration_months: 2, google_play_product_id: 'standard', google_play_base_plan_id: 'prepaid-2m' },
        { product_code: 'plus', display_name: 'Plus', price_idr: 99999, currency: 'IDR', guest_limit: 1500, duration_months: 2, google_play_product_id: 'plus', google_play_base_plan_id: 'prepaid-2m' },
        { product_code: 'pro', display_name: 'Pro', price_idr: 149000, currency: 'IDR', guest_limit: 3000, duration_months: 3, google_play_product_id: 'pro', google_play_base_plan_id: 'prepaid-3m' },
        { product_code: 'unlimited', display_name: 'Unlimited', price_idr: 500000, currency: 'IDR', guest_limit: null, duration_months: 6, google_play_product_id: 'unlimited', google_play_base_plan_id: 'prepaid-6m' },
      ]);
      if (url.includes('/rest/v1/payment_provider_settings?')) return json([{ provider: 'google_play', enabled: false }]);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/payments/catalog'), environment(), {} as ExecutionContext);
    expect(response.status).toBe(200);
    const catalog = await response.json() as { products: Array<Record<string, unknown>>; providers: Record<string, unknown> };
    expect(catalog.products).toMatchObject([
      { productCode: 'free', amountIdr: 0, guestLimit: 50, durationMonths: null, androidAvailable: false },
      { productCode: 'starter', amountIdr: 19000, guestLimit: 200, durationMonths: 2, googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', androidAvailable: false },
      { productCode: 'basic', amountIdr: 29000, guestLimit: 350, durationMonths: 2, googlePlayProductId: 'basic', googlePlayBasePlanId: 'prepaid-2m', androidAvailable: false },
      { productCode: 'standard', amountIdr: 49000, guestLimit: 850, durationMonths: 2, googlePlayProductId: 'standard', googlePlayBasePlanId: 'prepaid-2m', androidAvailable: false },
      { productCode: 'plus', amountIdr: 99999, guestLimit: 1500, durationMonths: 2, googlePlayProductId: 'plus', googlePlayBasePlanId: 'prepaid-2m', androidAvailable: false },
      { productCode: 'pro', amountIdr: 149000, guestLimit: 3000, durationMonths: 3, googlePlayProductId: 'pro', googlePlayBasePlanId: 'prepaid-3m', androidAvailable: false },
      { productCode: 'unlimited', amountIdr: 500000, guestLimit: null, durationMonths: 6, googlePlayProductId: 'unlimited', googlePlayBasePlanId: 'prepaid-6m', androidAvailable: false },
    ]);
    expect(catalog.products.every((product) => !('webAvailable' in product))).toBe(true);
    expect(Object.keys(catalog.providers)).toEqual(['googlePlay']);
    expect(catalog.providers.googlePlay).toMatchObject({ operational: false, alternativeBillingEnabled: false });
  });

  it('advertises Google Play checkout as operational with backend verification readiness', async () => {
    const env = configuredGooglePlayEnvironment();
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/rest/v1/rpc/list_billing_products')) return json([]);
      if (url.includes('/rest/v1/payment_provider_settings?')) return json([
        { provider: 'google_play', enabled: true },
      ]);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/payments/catalog'), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ providers: { googlePlay: {
      enabled: true, configured: true, verificationAvailable: true, operational: true,
    } } });
  });

  it('does not require a separate environment marker when the server credential and activation are ready', async () => {
    const env = configuredGooglePlayEnvironment();
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/rest/v1/rpc/list_billing_products')) return json([]);
      if (url.includes('/rest/v1/payment_provider_settings?')) return json([{ provider: 'google_play', enabled: true }]);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/payments/catalog'), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      providers: { googlePlay: { enabled: true, configured: true, verificationAvailable: true, operational: true } },
    });
  });

  it('blocks new Google Play orders if server credentials are withdrawn before database order creation', async () => {
    const env = configuredGooglePlayEnvironment();
    delete env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/checkout', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ productCode: 'starter', idempotencyKey }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not expose a Google Play notification webhook', async () => {
    const response = await worker.fetch(new Request('https://api.example.com/api/webhooks/google-play', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    }), configuredGooglePlayEnvironment(), {} as ExecutionContext);
    expect(response.status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('creates a Google Play prepaid order from server-owned mapping and account ID', async () => {
    const env = configuredGooglePlayEnvironment();
    const googlePlayAccountId = 'abcdef0123456789abcdef0123456789';
    const orderId = '41000000-0000-4000-8000-000000000004';
    const createdPayloads: unknown[] = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/payment_provider_settings?provider=eq.google_play')) return json([{ enabled: true }]);
      if (url.endsWith('/rest/v1/rpc/create_billing_order')) {
        createdPayloads.push(JSON.parse(String(init?.body)));
        return json({
          id: orderId, provider: 'google_play', productCode: 'starter', productName: 'Starter', amountIdr: 19000,
          currency: 'IDR', status: 'created', googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId,
        });
      }
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json({
        id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
        amountIdr: 19000, currency: 'IDR', externalOrderId: `BT-${orderId.replace(/-/g, '')}`, status: 'created',
        durationMonths: 2, googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId,
        createdAt: new Date().toISOString(),
      });
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/checkout', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ productCode: 'starter', idempotencyKey }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      order: { id: orderId, productCode: 'starter', amountIdr: 19000, status: 'created' },
      googlePlayAccountId,
    });
    expect(createdPayloads).toEqual([{ p_provider: 'google_play', p_product_code: 'starter', p_idempotency_key: idempotencyKey }]);
  });

  it('verifies and acknowledges a matching prepaid order', async () => {
    const env = configuredGooglePlayEnvironment();
    const googlePlayAccountId = 'abcdef0123456789abcdef0123456789';
    const orderId = '42000000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-for-worker-test-0001';
    const start = new Date(Date.now() - 60_000);
    const expiry = new Date(start);
    const day = expiry.getUTCDate();
    expiry.setUTCDate(1);
    expiry.setUTCMonth(expiry.getUTCMonth() + 2);
    expiry.setUTCDate(Math.min(day, new Date(Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth() + 1, 0)).getUTCDate()));
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', externalOrderId: `BT-${orderId.replace(/-/g, '')}`, status: 'created',
      durationMonths: 2, googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId,
      createdAt: new Date(Date.now() - 120_000).toISOString(),
    };
    const databaseWrites: Array<{ url: string; body: string }> = [];
    const googleCalls: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'google-access-token-for-worker-test', token_type: 'Bearer', expires_in: 3600 });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) {
        googleCalls.push(url);
        return json({
          subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
          startTime: start.toISOString(), latestOrderId: 'GPA.1234-5678-9012-34567',
          externalAccountIdentifiers: { obfuscatedExternalAccountId: googlePlayAccountId },
          lineItems: [{ productId: 'starter', expiryTime: expiry.toISOString(), offerDetails: { basePlanId: 'prepaid-2m' }, prepaidPlan: {} }],
        });
      }
      if (url.endsWith('/rest/v1/rpc/apply_google_play_status')) {
        const body = String(init?.body);
        databaseWrites.push({ url, body });
        return json({ status: 'paid', entitlementGranted: true, licenseExpiresAt: expiry.toISOString() });
      }
      if (url.endsWith('/purchases/subscriptions/starter/tokens/purchase-token-for-worker-test-0001:acknowledge')) {
        googleCalls.push(url);
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/rest/v1/rpc/get_my_billing_order')) return json({
        id: orderId, productCode: 'starter', productName: 'Starter', amountIdr: 19000, currency: 'IDR',
        status: 'paid', licenseExpiresAt: expiry.toISOString(),
      });
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ entitlementGranted: true, order: { id: orderId, status: 'paid' } });
    expect(databaseWrites).toHaveLength(1);
    const applied = JSON.parse(databaseWrites[0].body) as Record<string, unknown>;
    expect(applied).toMatchObject({
      p_order_id: orderId, p_google_play_account_id: googlePlayAccountId,
      p_product_id: 'starter', p_base_plan_id: 'prepaid-2m', p_order_status: 'active',
      p_source: 'play_verification', p_acknowledgement_state: 'ACKNOWLEDGEMENT_STATE_PENDING',
    });
    expect(applied.p_purchase_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(databaseWrites[0].body).not.toContain(purchaseToken);
    expect(googleCalls).toHaveLength(2);
    expect(googleCalls.some((url) => url.endsWith(':acknowledge'))).toBe(true);
  });

  it('identifies a test purchase with accelerated expiry as a backend validation rejection without granting entitlement', async () => {
    const env = configuredGooglePlayEnvironment();
    const googlePlayAccountId = 'abcdef0123456789abcdef0123456789';
    const orderId = '42005000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-for-accelerated-test-0001';
    const start = new Date(Date.now() - 60_000);
    const expiry = new Date(start.getTime() + 5 * 60_000);
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', status: 'created', durationMonths: 2,
      googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId,
      createdAt: new Date(Date.now() - 120_000).toISOString(),
    };
    const reviewWrites: Array<Record<string, unknown>> = [];
    const entitlementWrites: unknown[] = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'google-access-token-test-expiry', token_type: 'Bearer', expires_in: 3600 });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) return json({
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        startTime: start.toISOString(), externalAccountIdentifiers: { obfuscatedExternalAccountId: googlePlayAccountId },
        testPurchase: {},
        lineItems: [{ productId: 'starter', expiryTime: expiry.toISOString(), offerDetails: { basePlanId: 'prepaid-2m' }, prepaidPlan: {} }],
      });
      if (url.endsWith('/rest/v1/rpc/flag_google_play_order_review')) {
        reviewWrites.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json({ status: 'review_required' });
      }
      if (url.endsWith('/rest/v1/rpc/apply_google_play_status')) entitlementWrites.push(init?.body);
      throw new Error(`Unexpected ${url}`);
    });

    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      code: 'GOOGLE_PLAY_EXPIRY_MISMATCH', testPurchase: true,
      error: expect.stringContaining('masa berlaku'),
    });
    expect(reviewWrites).toMatchObject([{ p_order_id: orderId, p_provider_status: 'EXPIRY_MISMATCH' }]);
    expect(entitlementWrites).toEqual([]);
  });

  it('surfaces a Google Developer API outage as a completed transient response before any ledger write', async () => {
    const env = configuredGooglePlayEnvironment();
    const orderId = '42006000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-for-unavailable-api-0001';
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', status: 'created', durationMonths: 2,
      googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m',
      googlePlayAccountId: 'abcdef0123456789abcdef0123456789',
    };
    const writes: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url === 'https://oauth2.googleapis.com/token') return json({ error: 'unavailable' }, 503);
      if (url.includes('/rest/v1/rpc/apply_google_play_status') || url.includes('/rest/v1/rpc/flag_google_play_order_review')) writes.push(url);
      throw new Error(`Unexpected ${url}`);
    });

    const diagnosticLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken }),
    }), env, {} as ExecutionContext);
    const logged = diagnosticLog.mock.calls;
    diagnosticLog.mockRestore();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'GOOGLE_PLAY_API_UNAVAILABLE' });
    expect(logged).toEqual([['Google Play Developer API verification failed', 'GOOGLE_PLAY_OAUTH_HTTP_503']]);
    expect(JSON.stringify(logged)).not.toContain(purchaseToken);
    expect(writes).toEqual([]);
  });

  it('returns a typed validation rejection when the database RPC rejects an otherwise valid-looking Play result', async () => {
    const env = configuredGooglePlayEnvironment();
    const googlePlayAccountId = 'abcdef0123456789abcdef0123456789';
    const orderId = '42007000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-for-db-validation-0001';
    const start = new Date(Date.now() - 60_000);
    const expiry = new Date(start);
    const day = expiry.getUTCDate();
    expiry.setUTCDate(1);
    expiry.setUTCMonth(expiry.getUTCMonth() + 2);
    expiry.setUTCDate(Math.min(day, new Date(Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth() + 1, 0)).getUTCDate()));
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', status: 'created', durationMonths: 2,
      googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId,
      createdAt: new Date(start.getTime() - 60_000).toISOString(),
    };
    const ledgerWrites: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'google-access-token-db-validation', token_type: 'Bearer', expires_in: 3600 });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) return json({
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        startTime: start.toISOString(), externalAccountIdentifiers: { obfuscatedExternalAccountId: googlePlayAccountId },
        testPurchase: {},
        lineItems: [{ productId: 'starter', expiryTime: expiry.toISOString(), offerDetails: { basePlanId: 'prepaid-2m' }, prepaidPlan: {} }],
      });
      if (url.endsWith('/rest/v1/rpc/apply_google_play_status')) {
        ledgerWrites.push(url);
        return json({ code: 'P0001', message: 'GOOGLE_PLAY_EXPIRY_MISMATCH' }, 400);
      }
      throw new Error(`Unexpected ${url}`);
    });

    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'GOOGLE_PLAY_EXPIRY_MISMATCH', testPurchase: true });
    expect(ledgerWrites).toEqual([expect.stringContaining('/apply_google_play_status')]);
  });

  it('leaves entitlement unchanged when the Developer API omits an active purchase acknowledgement state', async () => {
    const env = configuredGooglePlayEnvironment();
    const googlePlayAccountId = 'abcdef0123456789abcdef0123456789';
    const orderId = '42010000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-without-ack-state-0001';
    const start = new Date(Date.now() - 60_000);
    const expiry = new Date(start);
    const day = expiry.getUTCDate();
    expiry.setUTCDate(1);
    expiry.setUTCMonth(expiry.getUTCMonth() + 2);
    expiry.setUTCDate(Math.min(day, new Date(Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth() + 1, 0)).getUTCDate()));
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', status: 'created', durationMonths: 2,
      googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId,
      createdAt: new Date(start.getTime() - 60_000).toISOString(),
    };
    const writes: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'google-access-token-no-ack', token_type: 'Bearer', expires_in: 3600 });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) return json({
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_UNSPECIFIED',
        startTime: start.toISOString(), externalAccountIdentifiers: { obfuscatedExternalAccountId: googlePlayAccountId },
        lineItems: [{ productId: 'starter', expiryTime: expiry.toISOString(), offerDetails: { basePlanId: 'prepaid-2m' }, prepaidPlan: {} }],
      });
      if (url.includes('/rest/v1/rpc/apply_google_play_status') || url.includes(':acknowledge')) writes.push(url);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(503);
    expect((await response.json() as { error: string }).error).toContain('acknowledgement');
    expect(writes).toEqual([]);
  });

  it('verifies a prepaid renewal as a distinct server-owned order', async () => {
    const env = configuredGooglePlayEnvironment();
    const googlePlayAccountId = 'bcdef0123456789abcdef0123456789a';
    const orderId = '42100000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-for-prepaid-renewal-0001';
    const start = new Date(Date.now() - 60_000);
    const expiry = new Date(start);
    const day = expiry.getUTCDate();
    expiry.setUTCDate(1);
    expiry.setUTCMonth(expiry.getUTCMonth() + 2);
    expiry.setUTCDate(Math.min(day, new Date(Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth() + 1, 0)).getUTCDate()));
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', externalOrderId: `BT-${orderId.replace(/-/g, '')}`, status: 'created',
      durationMonths: 2, googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId,
      createdAt: new Date(start.getTime() - 60_000).toISOString(),
    };
    let applied: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'google-access-token-for-renewal', token_type: 'Bearer', expires_in: 3600 });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) return json({
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        startTime: start.toISOString(), latestOrderId: 'GPA.1234-5678-9012-34568',
        externalAccountIdentifiers: { obfuscatedExternalAccountId: googlePlayAccountId },
        lineItems: [{ productId: 'starter', expiryTime: expiry.toISOString(), offerDetails: { basePlanId: 'prepaid-2m' }, prepaidPlan: {} }],
      });
      if (url.endsWith('/rest/v1/rpc/apply_google_play_status')) {
        applied = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return json({ status: 'paid', entitlementGranted: true, licenseExpiresAt: expiry.toISOString() });
      }
      if (url.endsWith('/rest/v1/rpc/get_my_billing_order')) return json({
        id: orderId, productCode: 'starter', status: 'paid', licenseExpiresAt: expiry.toISOString(),
      });
      throw new Error(`Unexpected ${url}`);
    });

    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ entitlementGranted: true, order: { id: orderId, status: 'paid' } });
    expect(applied).toMatchObject({
      p_order_id: orderId, p_google_play_account_id: googlePlayAccountId,
      p_order_status: 'active', p_product_id: 'starter', p_base_plan_id: 'prepaid-2m', p_source: 'play_verification',
    });
    expect(applied?.p_purchase_token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps verified access when Google is unavailable and retries the pending token after reconnect', async () => {
    const env = configuredGooglePlayEnvironment();
    const accountId = 'cdef0123456789abcdef0123456789ab';
    const orderId = '42110000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-for-reconnect-retry-001';
    const start = new Date(Date.now() - 60_000);
    const expiry = new Date(start);
    const day = expiry.getUTCDate();
    expiry.setUTCDate(1);
    expiry.setUTCMonth(expiry.getUTCMonth() + 2);
    expiry.setUTCDate(Math.min(day, new Date(Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth() + 1, 0)).getUTCDate()));
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', status: 'paid', durationMonths: 2,
      googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId: accountId,
      createdAt: new Date(start.getTime() - 60_000).toISOString(),
    };
    let unavailable = true;
    const applied: Array<Record<string, unknown>> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'google-access-token-for-reconnect', token_type: 'Bearer', expires_in: 3600 });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) return unavailable
        ? json({ error: 'temporarily unavailable' }, 503)
        : json({
          subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
          startTime: start.toISOString(), latestOrderId: 'GPA.1234-5678-9012-34569',
          externalAccountIdentifiers: { obfuscatedExternalAccountId: accountId },
          lineItems: [{ productId: 'starter', expiryTime: expiry.toISOString(), offerDetails: { basePlanId: 'prepaid-2m' }, prepaidPlan: {} }],
        });
      if (url.endsWith('/rest/v1/rpc/apply_google_play_status')) {
        applied.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json({ status: 'paid', entitlementGranted: true, licenseExpiresAt: expiry.toISOString() });
      }
      if (url.endsWith('/rest/v1/rpc/get_my_billing_order')) return json({
        id: orderId, productCode: 'starter', status: 'paid', licenseExpiresAt: expiry.toISOString(),
      });
      throw new Error(`Unexpected ${url}`);
    });
    const makeRequest = () => new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken }),
    });

    const diagnosticLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pending = await worker.fetch(makeRequest(), env, {} as ExecutionContext);
    const logged = diagnosticLog.mock.calls;
    diagnosticLog.mockRestore();
    expect(logged).toEqual([['Google Play Developer API verification failed', 'GOOGLE_PLAY_PUBLISHER_HTTP_503']]);
    expect(JSON.stringify(logged)).not.toContain(purchaseToken);
    expect(pending.status).toBe(503);
    expect((await pending.json() as { error: string }).error).toContain('tertunda');
    expect(applied).toHaveLength(0);

    unavailable = false;
    const recovered = await worker.fetch(makeRequest(), env, {} as ExecutionContext);
    expect(recovered.status).toBe(200);
    expect(await recovered.json()).toMatchObject({ entitlementGranted: true, order: { id: orderId, status: 'paid' } });
    expect(applied).toHaveLength(1);
    expect(applied[0]).toMatchObject({ p_order_id: orderId, p_order_status: 'active', p_source: 'play_verification' });
  });

  it('rejects a purchase token already used by another prepaid order', async () => {
    const env = configuredGooglePlayEnvironment();
    const accountId = 'def0123456789abcdef0123456789abc';
    const orderId = '42120000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-already-attached-to-order';
    const start = new Date(Date.now() - 60_000);
    const expiry = new Date(start);
    const day = expiry.getUTCDate();
    expiry.setUTCDate(1);
    expiry.setUTCMonth(expiry.getUTCMonth() + 2);
    expiry.setUTCDate(Math.min(day, new Date(Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth() + 1, 0)).getUTCDate()));
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', status: 'created', durationMonths: 2,
      googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId: accountId,
      createdAt: new Date(start.getTime() - 60_000).toISOString(),
    };
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'google-access-token-for-duplicate', token_type: 'Bearer', expires_in: 3600 });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) return json({
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        startTime: start.toISOString(), externalAccountIdentifiers: { obfuscatedExternalAccountId: accountId },
        lineItems: [{ productId: 'starter', expiryTime: expiry.toISOString(), offerDetails: { basePlanId: 'prepaid-2m' }, prepaidPlan: {} }],
      });
      if (url.endsWith('/rest/v1/rpc/apply_google_play_status')) return json({ message: 'GOOGLE_PLAY_TOKEN_REUSED' }, 400);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('sudah terkait') });
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/rpc/apply_google_play_status'), expect.anything());
    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('/purchases/subscriptions/starter/tokens/'), expect.anything());
  });

  it('revokes a prepaid entitlement on Developer API re-check when Play reports an early EXPIRED state', async () => {
    const env = configuredGooglePlayEnvironment();
    const accountId = 'abcdef0123456789abcdef0123456789';
    const orderId = '42200000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-for-api-revoke-fallback-01';
    const start = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
    const expiry = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', status: 'paid', durationMonths: 2,
      googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId: accountId,
      createdAt: new Date(start.getTime() - 60_000).toISOString(),
    };
    const requests: Array<{ url: string; body?: string }> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input); requests.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url === 'https://oauth2.googleapis.com/token') return json({
        access_token: 'google-access-token-for-revoke-fallback', token_type: 'Bearer', expires_in: 3600,
      });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) return json({
        subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        startTime: start.toISOString(), latestOrderId: 'GPA.1234-5678-9012-34567',
        externalAccountIdentifiers: { obfuscatedExternalAccountId: accountId },
        lineItems: [{ productId: 'starter', expiryTime: expiry.toISOString(), offerDetails: { basePlanId: 'prepaid-2m' }, prepaidPlan: {} }],
      });
      if (url.endsWith('/rest/v1/rpc/apply_google_play_status')) return json({
        status: 'revoked', entitlementGranted: false, licenseExpiresAt: expiry.toISOString(),
      });
      if (url.endsWith('/rest/v1/rpc/get_my_billing_order')) return json({
        id: orderId, productCode: 'starter', productName: 'Starter', amountIdr: 19000, currency: 'IDR',
        status: 'revoked', licenseExpiresAt: expiry.toISOString(),
      });
      throw new Error(`Unexpected ${url}`);
    });

    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ entitlementGranted: false, order: { id: orderId, status: 'revoked' } });
    const applied = JSON.parse(requests.find((request) => request.url.endsWith('/rest/v1/rpc/apply_google_play_status'))!.body!) as Record<string, unknown>;
    expect(applied).toMatchObject({
      p_order_id: orderId, p_order_status: 'revoked', p_provider_status: 'SUBSCRIPTION_STATE_EXPIRED',
      p_source: 'play_verification',
    });
  });

  it('rejects a Google Play prepaid purchase made with an unsupported promotional offer', async () => {
    const env = configuredGooglePlayEnvironment();
    const accountId = 'abcdef0123456789abcdef0123456789';
    const orderId = '43200000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-with-promo-offer-0001';
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', status: 'created', durationMonths: 2,
      googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId: accountId,
    };
    let reviewPayload: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'google-access-token-for-promo-test', token_type: 'Bearer', expires_in: 3600 });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) return json({
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        externalAccountIdentifiers: { obfuscatedExternalAccountId: accountId },
        lineItems: [{
          productId: 'starter', expiryTime: new Date(Date.now() + 60 * 86_400_000).toISOString(),
          offerDetails: { basePlanId: 'prepaid-2m', offerId: 'intro-30-days' }, prepaidPlan: {},
        }],
      });
      if (url.endsWith('/rest/v1/rpc/flag_google_play_order_review')) {
        reviewPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return json({ status: 'review_required' });
      }
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(409);
    expect(reviewPayload).toMatchObject({ p_order_id: orderId, p_provider_status: 'OFFER_NOT_SUPPORTED', p_source: 'play_verification' });
    expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('/rpc/apply_google_play_status'), expect.anything());
  });

  it.each(['reinstall', 'cross-device sign-in'])('recovers a token-only Play purchase after %s with no local order state', async () => {
    const env = configuredGooglePlayEnvironment();
    const googlePlayAccountId = 'abcdef0123456789abcdef0123456789';
    const orderId = '42500000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-for-token-only-recovery-001';
    const start = new Date(Date.now() - 60_000);
    const expiry = new Date(start);
    const day = expiry.getUTCDate();
    expiry.setUTCDate(1);
    expiry.setUTCMonth(expiry.getUTCMonth() + 2);
    expiry.setUTCDate(Math.min(day, new Date(Date.UTC(expiry.getUTCFullYear(), expiry.getUTCMonth() + 1, 0)).getUTCDate()));
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', externalOrderId: `BT-${orderId.replace(/-/g, '')}`, status: 'created',
      durationMonths: 2, googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId,
      createdAt: new Date(Date.now() - 120_000).toISOString(),
    };
    const calls: string[] = [];
    const writes: Array<Record<string, unknown>> = [];
    const processingOrder: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input); calls.push(url);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'google-access-token-for-recovery-test', token_type: 'Bearer', expires_in: 3600 });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) return json({
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
        startTime: start.toISOString(), latestOrderId: 'GPA.1234-5678-9012-34567',
        externalAccountIdentifiers: { obfuscatedExternalAccountId: googlePlayAccountId },
        lineItems: [{ productId: 'starter', expiryTime: expiry.toISOString(), offerDetails: { basePlanId: 'prepaid-2m' }, prepaidPlan: {} }],
      });
      if (url.includes(`/rest/v1/billing_orders?provider=eq.google_play&google_play_account_id=eq.${googlePlayAccountId}`)) return json([{ id: orderId }]);
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url.endsWith('/rest/v1/rpc/apply_google_play_status')) {
        writes.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        processingOrder.push('database-commit');
        return json({ status: 'paid', entitlementGranted: true, licenseExpiresAt: expiry.toISOString() });
      }
      if (url.endsWith(`/purchases/subscriptions/starter/tokens/${purchaseToken}:acknowledge`)) {
        processingOrder.push('google-acknowledgement');
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/rest/v1/rpc/get_my_billing_order')) return json({
        id: orderId, productCode: 'starter', productName: 'Starter', amountIdr: 19000, currency: 'IDR',
        status: 'paid', licenseExpiresAt: expiry.toISOString(),
      });
      throw new Error(`Unexpected ${url}`);
    });

    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ purchaseToken }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      entitlementGranted: true, order: { id: orderId, productCode: 'starter', status: 'paid' },
    });
    expect(calls.some((url) => url.includes(`/rest/v1/billing_orders?provider=eq.google_play&google_play_account_id=eq.${googlePlayAccountId}`))).toBe(true);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      p_order_id: orderId, p_google_play_account_id: googlePlayAccountId, p_order_status: 'active',
      p_product_id: 'starter', p_base_plan_id: 'prepaid-2m', p_source: 'play_verification',
    });
    expect(processingOrder).toEqual(['database-commit', 'google-acknowledgement']);
    expect(calls.some((url) => url.includes('/payment_provider_settings?provider=eq.google_play'))).toBe(false);
    expect(calls.some((url) => url.includes(`/rest/v1/billing_orders?provider=eq.google_play&google_play_account_id=eq.${googlePlayAccountId}`))).toBe(true);
  });

  it('does not grant an order when a verified token reports a different Play product', async () => {
    const env = configuredGooglePlayEnvironment();
    const googlePlayAccountId = 'abcdef0123456789abcdef0123456789';
    const orderId = '43000000-0000-4000-8000-000000000004';
    const purchaseToken = 'purchase-token-for-worker-mismatch-01';
    const order = {
      id: orderId, ownerId: userId, provider: 'google_play', productCode: 'starter', productName: 'Starter',
      amountIdr: 19000, currency: 'IDR', status: 'created', durationMonths: 2,
      googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m', googlePlayAccountId,
    };
    const requests: Array<{ url: string; body?: string }> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input); requests.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_billing_order_for_worker')) return json(order);
      if (url === 'https://oauth2.googleapis.com/token') return json({ access_token: 'google-access-token-for-worker-test', token_type: 'Bearer', expires_in: 3600 });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) return json({
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        startTime: new Date().toISOString(), externalAccountIdentifiers: { obfuscatedExternalAccountId: googlePlayAccountId },
        lineItems: [{ productId: 'standard', expiryTime: new Date(Date.now() + 60 * 86400000).toISOString(), offerDetails: { basePlanId: 'prepaid-2m' }, prepaidPlan: {} }],
      });
      if (url.endsWith('/rest/v1/rpc/flag_google_play_order_review')) return json({ status: 'review_required' });
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/payments/google-play/verify', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, purchaseToken }),
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(409);
    expect((await response.json() as { error: string }).error).toContain('ditahan untuk pemeriksaan');
    expect(requests.some((item) => item.url.endsWith('/rest/v1/rpc/flag_google_play_order_review'))).toBe(true);
    expect(requests.some((item) => item.url.endsWith('/rest/v1/rpc/apply_google_play_status'))).toBe(false);
  });

  it('serves customer payment status for Google Play orders only', async () => {
    const orderId = '41000000-0000-4000-8000-000000000098';
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_my_billing_order')) return json({
        id: orderId, provider: 'google_play', productCode: 'starter', status: 'paid',
      });
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request(`https://api.example.com/api/payments/orders/${orderId}`, {
      headers: { Authorization: 'Bearer user-jwt' },
    }), environment(), {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ order: {
      id: orderId, provider: 'google_play', productCode: 'starter', status: 'paid',
    } });
  });

  it('does not expose a retired provider order through the customer payment-status route', async () => {
    const orderId = '41000000-0000-4000-8000-000000000099';
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.endsWith('/rest/v1/rpc/get_my_billing_order')) return json({
        id: orderId, provider: 'midtrans', status: 'pending', snapToken: 'historical-session-token',
        redirectUrl: 'https://app.midtrans.com/snap/v2/vtweb/historical',
      });
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request(`https://api.example.com/api/payments/orders/${orderId}`, {
      headers: { Authorization: 'Bearer user-jwt' },
    }), environment(), {} as ExecutionContext);
    expect(response.status).toBe(404);
    const body = await response.text();
    expect(body).not.toContain('midtrans');
    expect(body).not.toContain('historical-session-token');
    expect(body).not.toContain('redirectUrl');
  });

  it('does not register retired non-Google payment checkout or webhook routes', async () => {
    const retiredRoutes = [
      '/api/payments/midtrans/checkout',
      '/api/webhooks/midtrans',
      '/api/webhooks/trakteer',
    ];
    for (const path of retiredRoutes) {
      const response = await worker.fetch(new Request(`https://api.example.com${path}`, { method: 'POST', body: '{}' }),
        environment(), {} as ExecutionContext);
      expect(response.status).toBe(404);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('requires server credentials for the audited Super Admin activation flow', async () => {
    const env = configuredGooglePlayEnvironment();
    const credential = env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    delete env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    const calls: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input); calls.push(url);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/profiles?')) return json([{ account_status: 'active', is_platform_admin: true }]);
      if (url.endsWith('/rest/v1/rpc/set_google_play_provider_setting_by_worker')) return json({});
      if (url.includes('/rest/v1/payment_provider_settings?provider=eq.google_play')) return json([
        { provider: 'google_play', enabled: true, public_config: {}, updated_at: new Date().toISOString() },
      ]);
      throw new Error(`Unexpected ${url}`);
    });
    const makeRequest = () => new Request('https://api.example.com/api/platform/payments', {
      method: 'PUT', headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'google_play', enabled: true, publicConfig: {} }),
    });
    const denied = await worker.fetch(makeRequest(), env, {} as ExecutionContext);
    expect(denied.status).toBe(409);
    const deniedBody = await denied.json() as { error: string };
    expect(deniedBody.error).toContain('Akses verifikasi Google Play di server belum siap');
    expect(deniedBody.error).toContain('Runtime Worker tidak menerima binding service-account secret.');
    expect(deniedBody.error).not.toContain('-----BEGIN PRIVATE KEY-----');
    expect(calls.some((url) => url.endsWith('/rest/v1/rpc/set_google_play_provider_setting_by_worker'))).toBe(false);

    const status = await worker.fetch(new Request('https://api.example.com/api/platform/payments', {
      headers: { Authorization: 'Bearer admin-jwt' },
    }), env, {} as ExecutionContext);
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ providers: [{
      provider: 'google_play', serverConfigured: false, serverConfigurationIssue: 'service_account_secret_missing',
    }] });

    env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = credential;
    const enabled = await worker.fetch(makeRequest(), env, {} as ExecutionContext);
    expect(enabled.status).toBe(200);
    expect(await enabled.json()).toMatchObject({ providers: [{
      provider: 'google_play', enabled: true, serverConfigured: true, serverConfigurationIssue: null, operational: true,
    }] });
    expect(calls.filter((url) => url.endsWith('/rest/v1/rpc/set_google_play_provider_setting_by_worker'))).toHaveLength(1);
  });

  it.each(['midtrans', 'xendit', 'trakteer'])(
    'rejects retired provider configuration for %s', async (provider) => {
      vi.mocked(fetch).mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith('/auth/v1/user')) return json({ id: userId });
        if (url.includes('/rest/v1/profiles?')) return json([{ account_status: 'active', is_platform_admin: true }]);
        throw new Error(`Unexpected ${url}`);
      });
      const response = await worker.fetch(new Request('https://api.example.com/api/platform/payments', {
        method: 'PUT', headers: { Authorization: 'Bearer admin-jwt', 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, enabled: true, publicConfig: {} }),
      }), environment(), {} as ExecutionContext);
      expect(response.status).toBe(400);
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  it('allows same-origin Web requests on the combined production Worker', async () => {
    const env = environment();
    delete env.ALLOWED_ORIGINS;
    const response = await worker.fetch(new Request('https://buku.example.com/api/errors', {
      method: 'OPTIONS', headers: { Origin: 'https://buku.example.com' },
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://buku.example.com');
  });

  it('forwards staff sync with the user JWT so PostgREST RLS is enforced', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input); requests.push({ url, init });
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/guests?idempotency_key=')) return json([]);
      if (url.endsWith('/rest/v1/rpc/reserve_guest_quota')) return json({ reservationId: '50000000-0000-4000-8000-000000000005', units: 2, remainingUnits: 2 });
      if (url.endsWith('/rest/v1/guests')) return json([{ id: guestId }], 201);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/sync/guests', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ id: guestId, eventId, idempotencyKey, guestName: 'Tamu Uji', visitPurpose: 'Janji temu', attendeeCount: 2, arrivedAt: new Date().toISOString() }),
    }), environment(), {} as ExecutionContext);
    expect(response.status).toBe(201);
    const insert = requests.find((item) => item.url.endsWith('/rest/v1/guests'));
    expect(new Headers(insert?.init?.headers).get('Authorization')).toBe('Bearer user-jwt');
    expect(insert?.init?.body).toContain('"input_method":"staff"');
    expect(insert?.init?.body).toContain('"visit_purpose":"Janji temu"');
    expect(insert?.init?.body).toContain('"quota_reservation_id":"50000000-0000-4000-8000-000000000005"');
    const allocation = requests.find((item) => item.url.endsWith('/rest/v1/rpc/reserve_guest_quota'));
    expect(allocation?.init?.body).toContain(`"p_request_key":"${idempotencyKey}"`);
  });

  it('keeps local sync data queued when the server says account quota is exhausted', async () => {
    const requests: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input); requests.push(url);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/guests?idempotency_key=')) return json([]);
      if (url.endsWith('/rest/v1/rpc/reserve_guest_quota')) return json({ message: 'GUEST_QUOTA_EXHAUSTED' }, 400);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/sync/guests', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ id: guestId, eventId, idempotencyKey, guestName: 'Tamu Uji', attendeeCount: 2, arrivedAt: new Date().toISOString() }),
    }), environment(), {} as ExecutionContext);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'GUEST_QUOTA_EXHAUSTED' });
    expect(requests.some((url) => url.endsWith('/rest/v1/guests'))).toBe(false);
  });

  it('re-allocates an expired offline reservation before retrying a guest insert', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    let attempts = 0;
    const replacementId = '60000000-0000-4000-8000-000000000006';
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input); requests.push({ url, init });
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/guests?idempotency_key=')) return json([]);
      if (url.endsWith('/rest/v1/guests')) {
        attempts += 1;
        return attempts === 1 ? json({ message: 'INVALID_QUOTA_RESERVATION' }, 400) : json([{ id: guestId }], 201);
      }
      if (url.endsWith('/rest/v1/rpc/reserve_guest_quota')) return json({ reservationId: replacementId, units: 2, remainingUnits: 2 });
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/sync/guests', {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ id: guestId, eventId, idempotencyKey, quotaReservationId: '70000000-0000-4000-8000-000000000007', deviceId: '80000000-0000-4000-8000-000000000008', guestName: 'Tamu Offline', attendeeCount: 2, arrivedAt: new Date().toISOString() }),
    }), environment(), {} as ExecutionContext);
    expect(response.status).toBe(201);
    expect(attempts).toBe(2);
    const inserts = requests.filter((item) => item.url.endsWith('/rest/v1/guests'));
    expect(inserts[0].init?.body).toContain('"quota_reservation_id":"70000000-0000-4000-8000-000000000007"');
    expect(inserts[1].init?.body).toContain(`"quota_reservation_id":"${replacementId}"`);
  });

  it('accepts a public submission with matching replay IDs and a structured purpose', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input); requests.push({ url, init });
      if (url.endsWith('/rest/v1/rpc/is_feature_enabled')) return json(true);
      if (url.endsWith('/rest/v1/rpc/is_feature_enabled_for_user')) return json(true);
      if (url.includes('/rest/v1/events?')) return json([{ id: eventId, owner_id: userId, status: 'active', self_service_enabled: true }]);
      if (url.includes('/rest/v1/profiles?')) return json([{ account_status: 'active' }]);
      if (url.endsWith('/rest/v1/guests')) return json([{ id: guestId }], 201);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/public/guests', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': guestId },
      body: JSON.stringify({ id: guestId, eventId, idempotencyKey: guestId, guestName: 'Tamu Desa', visitPurpose: 'Surat & administrasi', attendeeCount: 1, arrivedAt: new Date().toISOString() }),
    }), environment(), {} as ExecutionContext);
    expect(response.status).toBe(201);
    const insert = requests.find((item) => item.url.endsWith('/rest/v1/guests'));
    expect(insert?.init?.body).toContain('"visit_purpose":"Surat & administrasi"');
    expect(insert?.init?.body).toContain(`"idempotency_key":"${guestId}"`);
  });

  it('blocks public submissions when the event owner has a disabled account override', async () => {
    const requests: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input); requests.push(url);
      if (url.endsWith('/rest/v1/rpc/is_feature_enabled')) return json(true);
      if (url.includes('/rest/v1/events?')) return json([{ id: eventId, owner_id: userId, status: 'active', self_service_enabled: true }]);
      if (url.includes('/rest/v1/profiles?')) return json([{ account_status: 'active' }]);
      if (url.endsWith('/rest/v1/rpc/is_feature_enabled_for_user')) return json(false);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/public/guests', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': guestId },
      body: JSON.stringify({ id: guestId, eventId, idempotencyKey: guestId, guestName: 'Tamu Uji', attendeeCount: 1 }),
    }), environment(), {} as ExecutionContext);
    expect(response.status).toBe(403);
    expect(requests.some((url) => url.endsWith('/rest/v1/guests'))).toBe(false);
  });

  it('fails closed when the account submission override cannot be verified', async () => {
    const requests: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input); requests.push(url);
      if (url.endsWith('/rest/v1/rpc/is_feature_enabled')) return json(true);
      if (url.includes('/rest/v1/events?')) return json([{ id: eventId, owner_id: userId, status: 'active', self_service_enabled: true }]);
      if (url.includes('/rest/v1/profiles?')) return json([{ account_status: 'active' }]);
      if (url.endsWith('/rest/v1/rpc/is_feature_enabled_for_user')) return json({ message: 'unavailable' }, 500);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/public/guests', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': guestId },
      body: JSON.stringify({ id: guestId, eventId, idempotencyKey: guestId, guestName: 'Tamu Uji', attendeeCount: 1 }),
    }), environment(), {} as ExecutionContext);
    expect(response.status).toBe(503);
    expect(requests.some((url) => url.endsWith('/rest/v1/guests'))).toBe(false);
  });

  it('stores a verified cover below cloud/bukutamu tenant prefix', async () => {
    const env = environment();
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/events?')) return json([{ id: eventId, owner_id: userId, photo_path: null, event_profiles: [] }]);
      throw new Error(`Unexpected ${url}`);
    });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const response = await worker.fetch(new Request(`https://api.example.com/api/media/events/${eventId}/cover`, {
      method: 'POST', headers: { Authorization: 'Bearer user-jwt', 'Content-Type': 'image/png' }, body: png,
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(201);
    const body = await response.json() as { path: string };
    expect(body.path).toMatch(new RegExp(`^bukutamu/tenants/${userId}/events/${eventId}/cover/[0-9a-f-]{36}\\.png$`));
    expect(env.BukuTamu.put).toHaveBeenCalledWith(body.path, expect.any(ArrayBuffer), expect.objectContaining({ httpMetadata: { contentType: 'image/png' } }));
  });

  it('returns CORS headers on private binary media responses', async () => {
    const env = environment();
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/events?')) return json([{ id: eventId, owner_id: userId }]);
      throw new Error(`Unexpected ${url}`);
    });
    vi.mocked(env.BukuTamu.get).mockResolvedValue({ body: new Uint8Array([1, 2, 3]).buffer, httpMetadata: { contentType: 'image/jpeg' }, etag: 'test-etag' } as unknown as R2ObjectBody);
    const key = `bukutamu/tenants/${userId}/events/${eventId}/cover/50000000-0000-4000-8000-000000000005.jpg`;
    const response = await worker.fetch(new Request(`https://api.example.com/api/media/${key}`, {
      headers: { Authorization: 'Bearer user-jwt', Origin: 'http://localhost:5173' },
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(response.headers.get('Cache-Control')).toContain('private');
  });

  it('does not expose public event metadata or media for disabled events', async () => {
    const env = environment();
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rest/v1/events?')) return json([{ id: eventId, owner_id: userId, status: 'disabled', photo_path: null, event_profiles: [] }]);
      throw new Error(`Unexpected ${url}`);
    });
    const metadata = await worker.fetch(new Request('https://api.example.com/api/public/events/acara-nonaktif'), env, {} as ExecutionContext);
    expect(metadata.status).toBe(404);
    const key = `bukutamu/tenants/${userId}/events/${eventId}/cover/50000000-0000-4000-8000-000000000005.jpg`;
    const media = await worker.fetch(new Request(`https://api.example.com/api/public/media/${key}`), env, {} as ExecutionContext);
    expect(media.status).toBe(404);
    expect(env.BukuTamu.get).not.toHaveBeenCalled();
  });

  it('uses the backend-resolved theme on public event metadata', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/rest/v1/events?')) return json([{ id: eventId, owner_id: userId, status: 'active', event_type: 'Acara formal', theme_id: 'black-luxury', event_profiles: [] }]);
      if (url.includes('/rest/v1/profiles?')) return json([{ account_status: 'active' }]);
      if (url.endsWith('/rest/v1/rpc/resolve_event_theme')) return json('clean-ivory');
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/public/events/acara-formal'), environment(), {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ themeId: 'clean-ivory' });
  });

  it('accepts sanitized Web diagnostics without embedding a GitHub credential', async () => {
    const tasks: Promise<void>[] = [];
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input); requests.push({ url, init });
      if (url.endsWith('/rest/v1/rpc/record_error_report')) return json({ fingerprint: 'a'.repeat(64) });
      if (url.includes('/rest/v1/error_reports?')) return json([]);
      if (url.endsWith('/rest/v1/rpc/mark_error_github')) return json(null);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/errors', {
      method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fingerprint: 'a'.repeat(64), errorName: 'Error', message: 'Failed token=private-value', route: '/app', platform: 'web', source: 'window', appVersion: '0.1.0' }),
    }), environment(), { waitUntil: (task: Promise<void>) => tasks.push(task) } as ExecutionContext);
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ ok: true, github: 'not_configured' });
    await Promise.all(tasks);
    const recorded = requests.find((item) => item.url.endsWith('/rpc/record_error_report'));
    expect(recorded?.init?.body).toContain('[redacted]');
    expect(recorded?.init?.body).not.toContain('private-value');
  });

  it('rejects native diagnostics without the Capacitor origin even if an extractable APK secret is supplied', async () => {
    const response = await worker.fetch(new Request('https://api.example.com/api/errors', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'ErrorReporter extractable-apk-secret-that-must-not-be-used' },
      body: JSON.stringify({ fingerprint: 'b'.repeat(64), errorName: 'RuntimeException', message: 'Native crash', route: '/native', platform: 'android', source: 'native-crash', appVersion: '1.1.0' }),
    }), environment(), {} as ExecutionContext);
    expect(response.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('accepts bounded Android diagnostics from Capacitor without embedding a reporter secret', async () => {
    const tasks: Promise<void>[] = [];
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/rest/v1/rpc/record_error_report')) return json({ fingerprint: 'b'.repeat(64) });
      if (url.includes('/rest/v1/error_reports?')) return json([]);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/errors', {
      method: 'POST', headers: { Origin: 'https://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fingerprint: 'b'.repeat(64), errorName: 'RuntimeException', message: 'Native crash', route: '/native', platform: 'android', source: 'native-crash', appVersion: '1.1.0' }),
    }), environment(), { waitUntil: (task: Promise<void>) => tasks.push(task) } as ExecutionContext);
    expect(response.status).toBe(202);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://localhost');
    await Promise.all(tasks);
  });

  it('streams and rejects oversized diagnostic bodies before buffering them', async () => {
    const response = await worker.fetch(new Request('https://api.example.com/api/errors', {
      method: 'POST', headers: { Origin: 'https://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fingerprint: 'b'.repeat(64), errorName: 'Error', message: 'x'.repeat(13_000), route: '/', platform: 'android', source: 'window', appVersion: '1.1.0' }),
    }), environment(), {} as ExecutionContext);
    expect(response.status).toBe(413);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('deduplicates and links a GitHub issue using only server-side configuration', async () => {
    const tasks: Promise<void>[] = [];
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const report = { fingerprint: 'c'.repeat(64), error_name: 'Error', message: 'Sanitized failure', route: '/app', platform: 'pwa', source: 'window', app_version: '0.1.0', occurrences: 2, last_seen_at: new Date().toISOString(), github_issue_number: null, github_issue_url: null };
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input); requests.push({ url, init });
      if (url.endsWith('/rest/v1/rpc/record_error_report')) return json(report);
      if (url.includes('/rest/v1/error_reports?')) return json([report]);
      if (url.startsWith('https://api.github.com/search/issues?')) return json({ items: [] });
      if (url === 'https://api.github.com/repos/wnr-code/Buku-Tamu/issues') return json({ number: 42, html_url: 'https://github.com/wnr-code/Buku-Tamu/issues/42' }, 201);
      if (url.endsWith('/rest/v1/rpc/mark_error_github')) return json(null);
      throw new Error(`Unexpected ${url}`);
    });
    const env = { ...environment(), GITHUB_ISSUE_TOKEN: 'server-only-test-token', GITHUB_ISSUE_OWNER: 'wnr-code', GITHUB_ISSUE_REPO: 'Buku-Tamu' };
    const response = await worker.fetch(new Request('https://api.example.com/api/errors', {
      method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
      body: JSON.stringify({ fingerprint: 'c'.repeat(64), errorName: 'Error', message: 'Sanitized failure', route: '/app', platform: 'pwa', source: 'window', appVersion: '0.1.0' }),
    }), env, { waitUntil: (task: Promise<void>) => tasks.push(task) } as ExecutionContext);
    expect(response.status).toBe(202);
    await Promise.all(tasks);
    const search = requests.find((item) => item.url.startsWith('https://api.github.com/search/issues?'));
    expect(decodeURIComponent(search?.url || '')).toContain('is:issue in:body');
    expect(decodeURIComponent(search?.url || '')).toContain('c'.repeat(64));
    const issue = requests.find((item) => item.url.endsWith('/repos/wnr-code/Buku-Tamu/issues'));
    expect(new Headers(issue?.init?.headers).get('Authorization')).toBe('Bearer server-only-test-token');
    expect(issue?.init?.body).toContain('memerlukan peninjauan developer');
    const linked = requests.filter((item) => item.url.endsWith('/rpc/mark_error_github')).at(-1);
    expect(linked?.init?.body).toContain('"p_status":"linked"');
    expect(linked?.init?.body).toContain('"p_issue_number":42');
  });

  it('runs authenticated read-only service probes for the platform health panel', async () => {
    const env = environment();
    vi.mocked(env.BukuTamu.list).mockResolvedValue({ objects: [], truncated: false } as unknown as R2Objects);
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/profiles?') && url.includes('select=account_status')) return json([{ account_status: 'active', is_platform_admin: true }]);
      if (url.endsWith('/rest/v1/profiles?select=id&limit=1')) return json([]);
      if (url.endsWith('/auth/v1/health')) return json({ status: 'ok' });
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/platform/health', {
      headers: { Authorization: 'Bearer admin-jwt' },
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      services: {
        postgres: { operational: true }, auth: { operational: true }, worker: { operational: true },
        storage: { operational: true }, config: { operational: true }, rateLimit: { operational: true },
      },
    });
    expect(env.BukuTamu.list).toHaveBeenCalledWith({ prefix: 'bukutamu/health-check/', limit: 1 });
    expect(env.APP_CONFIG.get).toHaveBeenCalledWith('config:public');
    expect(env.RATE_LIMIT.get).toHaveBeenCalledWith('health:read-only-probe');
  });

  it('reports a failed dependency probe instead of equating bindings with availability', async () => {
    const env = environment();
    vi.mocked(env.BukuTamu.list).mockResolvedValue({ objects: [], truncated: false } as unknown as R2Objects);
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/profiles?') && url.includes('select=account_status')) return json([{ account_status: 'active', is_platform_admin: true }]);
      if (url.endsWith('/rest/v1/profiles?select=id&limit=1')) return json([]);
      if (url.endsWith('/auth/v1/health')) return json({ error: 'unavailable' }, 503);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/platform/health', {
      headers: { Authorization: 'Bearer admin-jwt' },
    }), env, {} as ExecutionContext);
    expect(await response.json()).toMatchObject({ ok: false, services: { auth: { operational: false }, postgres: { operational: true } } });
  });

  it('rejects cross-origin browser requests and reports missing bindings honestly', async () => {
    const env = environment();
    const rejected = await worker.fetch(new Request('https://api.example.com/api/health', { headers: { Origin: 'https://attacker.example' } }), env, {} as ExecutionContext);
    expect(rejected.status).toBe(403);
    const health = await worker.fetch(new Request('https://api.example.com/api/health'), { ...env, BukuTamu: undefined }, {} as ExecutionContext);
    expect(await health.json()).toMatchObject({ ok: false, bindings: { r2: false } });
  });

  it('rejects event deletion for a non-admin without touching object storage', async () => {
    const env = environment();
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/profiles?')) return json([{ account_status: 'active', is_platform_admin: false }]);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request(`https://api.example.com/api/platform/events/${eventId}`, {
      method: 'DELETE', headers: { Authorization: 'Bearer user-jwt' },
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(403);
    expect(env.BukuTamu.list).not.toHaveBeenCalled();
  });

  it('verifies event media empty before forwarding audited deletion with the admin JWT', async () => {
    const env = environment();
    const calls: string[] = [];
    vi.mocked(env.BukuTamu.list).mockImplementation(async () => { calls.push('r2'); return { objects: [], truncated: false } as unknown as R2Objects; });
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/profiles?')) return json([{ account_status: 'active', is_platform_admin: true }]);
      if (url.includes('/rest/v1/events?')) return json([{ id: eventId, owner_id: userId }]);
      if (url.includes('/storage/v1/object/list/event-media')) { calls.push('legacy'); return json([]); }
      if (url.endsWith('/rest/v1/rpc/delete_platform_event')) {
        calls.push('database');
        expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer admin-jwt');
        expect(init?.body).toContain(`"p_event_id":"${eventId}"`);
        return json(null);
      }
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request(`https://api.example.com/api/platform/events/${eventId}`, {
      method: 'DELETE', headers: { Authorization: 'Bearer admin-jwt' },
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(calls.indexOf('database')).toBeGreaterThan(calls.indexOf('r2'));
    expect(calls.indexOf('database')).toBeGreaterThan(calls.lastIndexOf('legacy'));
  });

  it('keeps the event row when R2 verification fails and canonicalizes media prefixes', async () => {
    const env = environment();
    const calls: string[] = [];
    vi.mocked(env.BukuTamu.list).mockResolvedValue({ objects: [{ key: 'undeleted' }], truncated: false } as unknown as R2Objects);
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input); calls.push(url);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/profiles?')) return json([{ account_status: 'active', is_platform_admin: true }]);
      if (url.includes('/rest/v1/events?')) return json([{ id: eventId, owner_id: userId }]);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request(`https://api.example.com/api/platform/events/${eventId.toUpperCase()}`, {
      method: 'DELETE', headers: { Authorization: 'Bearer admin-jwt' },
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(502);
    expect(vi.mocked(env.BukuTamu.list).mock.calls[0][0]?.prefix).toBe(`bukutamu/tenants/${userId}/events/${eventId}/`);
    expect(calls.some((url) => url.endsWith('/rpc/delete_platform_event'))).toBe(false);
  });

  it('allows an active admin to run the durable account purge queue', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/v1/user')) return json({ id: userId });
      if (url.includes('/rest/v1/profiles?')) return json([{ account_status: 'active', is_platform_admin: true }]);
      if (url.endsWith('/rest/v1/rpc/claim_account_deletions')) return json([]);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(new Request('https://api.example.com/api/platform/purge', {
      method: 'POST', headers: { Authorization: 'Bearer admin-jwt' },
    }), environment(), {} as ExecutionContext);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, summary: { claimed: 0, completed: 0, failed: 0 } });
  });
});
