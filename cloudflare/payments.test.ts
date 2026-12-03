import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMidtransStatus, mapMidtransStatus, normalizeIdrGrossAmount, parseMidtransNotification, parseMidtransStatus, parseTrakteerReceipt, paymentProviderRuntime, verifyMidtransNotification, verifyWebhookToken } from './payments';
import worker from './worker';
import type { Env } from './env';

const secret = 'test-webhook-secret-with-enough-entropy';
const raw = JSON.stringify({ transaction_id: 'tr_test-001', supporter_name: 'Nama Rahasia', supporter_email: 'private@example.com', price: 50000 });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function environment(): Env {
  const kv = { get: vi.fn(async () => null), put: vi.fn(async () => undefined) } as unknown as KVNamespace;
  return { SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'server-service-placeholder', TRAKTEER_WEBHOOK_TOKEN: secret, RATE_LIMIT: kv, APP_CONFIG: kv, BukuTamu: {} as R2Bucket };
}
function webhook(body = raw, token = secret) {
  return new Request('https://api.example.com/api/webhooks/trakteer', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Webhook-Token': token }, body });
}

beforeEach(() => vi.stubGlobal('fetch', vi.fn()));

describe('payment receipt security', () => {
  it('compares webhook tokens without accepting missing or short configuration', async () => {
    await expect(verifyWebhookToken(secret, secret)).resolves.toBe(true);
    await expect(verifyWebhookToken('wrong-secret-value', secret)).resolves.toBe(false);
    await expect(verifyWebhookToken('short', 'short')).resolves.toBe(false);
    await expect(verifyWebhookToken(secret, undefined)).resolves.toBe(false);
  });

  it('keeps Midtrans offline until the server acknowledges the reviewed Signature Secret Key configuration', async () => {
    const env = {
      ...environment(), MIDTRANS_SERVER_KEY: 'midtrans-server-key-placeholder',
      MIDTRANS_SIGNATURE_SECRET_KEY: 'midtrans-signature-placeholder', MIDTRANS_ENVIRONMENT: 'sandbox',
    };
    expect(paymentProviderRuntime(env).midtrans.configured).toBe(false);
    await expect(getMidtransStatus(env, 'BT-00000000000000000000000000000000')).rejects.toThrow('MIDTRANS_NOT_CONFIGURED');
    expect(fetch).not.toHaveBeenCalled();
    env.MIDTRANS_SIGNATURE_CONFIG_VERIFIED = 'verified';
    expect(paymentProviderRuntime(env).midtrans.configured).toBe(true);
    env.MIDTRANS_SIGNATURE_SECRET_KEY = 'short';
    expect(paymentProviderRuntime(env).midtrans.configured).toBe(false);
  });

  it('verifies notifications with the Signature Secret Key and supports safe key rotation', async () => {
    const signatureSecretKey = 'signature-secret-placeholder-for-test';
    const previousSecretKey = 'previous-signature-secret-placeholder';
    const signatureFor = async (key: string) => {
      const digest = await crypto.subtle.digest('SHA-512', new TextEncoder().encode('BT-ORDER-1' + '200' + '99999.00' + key));
      return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    };
    const signature = await signatureFor(signatureSecretKey);
    const notification = parseMidtransNotification(JSON.stringify({
      order_id: 'BT-ORDER-1', status_code: '200', gross_amount: '99999.00', signature_key: signature,
    }));
    expect(notification).not.toBeNull();
    await expect(verifyMidtransNotification(notification!, signatureSecretKey)).resolves.toBe(true);
    await expect(verifyMidtransNotification(notification!, 'wrong-key-placeholder')).resolves.toBe(false);
    const oldSignatureNotification = { ...notification!, signatureKey: await signatureFor(previousSecretKey) };
    await expect(verifyMidtransNotification(oldSignatureNotification, signatureSecretKey, previousSecretKey)).resolves.toBe(true);
    await expect(verifyMidtransNotification(oldSignatureNotification, signatureSecretKey)).resolves.toBe(false);
    expect(parseMidtransNotification(JSON.stringify({ order_id: 'BT-ORDER-1', status_code: '200', gross_amount: '1.01', signature_key: signature }))).toBeNull();
  });

  it('maps only authoritative terminal statuses to a paid grant candidate', () => {
    expect(normalizeIdrGrossAmount('99999.00')).toBe('99999');
    expect(normalizeIdrGrossAmount('99999.01')).toBeNull();
    const status = (overrides: Record<string, unknown>) => parseMidtransStatus({
      order_id: 'BT-ORDER-1', transaction_id: 'txn-transaction-1', status_code: '200',
      gross_amount: '99999.00', currency: 'IDR', transaction_status: 'settlement', ...overrides,
    });
    expect(mapMidtransStatus(status({})!)).toBe('paid');
    expect(mapMidtransStatus(status({ transaction_status: 'capture', payment_type: 'credit_card', fraud_status: 'accept' })!)).toBe('paid');
    expect(mapMidtransStatus(status({ transaction_status: 'capture', payment_type: 'bank_transfer' })!)).toBe('review_required');
    expect(mapMidtransStatus(status({ transaction_status: 'settlement', fraud_status: 'challenge' })!)).toBe('review_required');
    expect(mapMidtransStatus(status({ transaction_status: 'expire' })!)).toBe('expired');
  });

  it('keeps only a bounded transaction ID and payload digest', async () => {
    const receipt = await parseTrakteerReceipt(raw);
    expect(receipt?.transactionId).toBe('tr_test-001');
    expect(receipt?.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(receipt)).not.toContain('Nama Rahasia');
    expect(JSON.stringify(receipt)).not.toContain('private@example.com');
    await expect(parseTrakteerReceipt('{bad json')).resolves.toBeNull();
    await expect(parseTrakteerReceipt(JSON.stringify({ transaction_id: 'bad id with spaces' }))).resolves.toBeNull();
    await expect(parseTrakteerReceipt(`{"transaction_id":"tr_test","padding":"${'x'.repeat(17_000)}"}`)).resolves.toBeNull();
  });

  it('reports runtime readiness as booleans without exposing secret values', () => {
    const status = paymentProviderRuntime(environment());
    expect(status.trakteer).toEqual({ configured: true, checkoutImplemented: false });
    expect(status.xendit.configured).toBe(false);
    expect(JSON.stringify(status)).not.toContain(secret);
  });

  it('rejects invalid webhook credentials before reading a receipt', async () => {
    const response = await worker.fetch(webhook(raw, 'incorrect-token'), environment(), {} as ExecutionContext);
    expect(response.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects an oversized streamed body before any database write', async () => {
    const oversized = JSON.stringify({ transaction_id: 'tr_large', padding: 'x'.repeat(17_000) });
    const response = await worker.fetch(webhook(oversized), environment(), {} as ExecutionContext);
    expect(response.status).toBe(413);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stores a verified receipt without raw supporter PII or granting entitlement', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input); requests.push({ url, init });
      if (url.includes('/payment_provider_settings?')) return json([{ enabled: true }]);
      if (url.includes('/payment_webhook_events?on_conflict=')) return json([{ id: '70000000-0000-4000-8000-000000000001' }], 201);
      throw new Error(`Unexpected ${url}`);
    });
    const response = await worker.fetch(webhook(), environment(), {} as ExecutionContext);
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ status: 'review_required', entitlementGranted: false });
    const stored = requests.find((request) => request.url.includes('on_conflict='))?.init?.body;
    expect(stored).not.toContain('Nama Rahasia');
    expect(stored).not.toContain('private@example.com');
    expect(stored).toContain('"status":"review_required"');
    expect(requests.some((request) => request.url.includes('entitlement_grants'))).toBe(false);
  });

  it('deduplicates a retry and rejects reuse of an ID for another payload', async () => {
    const receipt = await parseTrakteerReceipt(raw);
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/payment_provider_settings?')) return json([{ enabled: true }]);
      if (url.includes('/payment_webhook_events?on_conflict=')) return json([], 201);
      if (url.includes('/payment_webhook_events?provider=')) return json([{ payload_sha256: receipt?.payloadHash }]);
      throw new Error(`Unexpected ${url}`);
    });
    const duplicate = await worker.fetch(webhook(), environment(), {} as ExecutionContext);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({ duplicate: true, entitlementGranted: false });
    const conflict = await worker.fetch(webhook(raw.replace('50000', '75000')), environment(), {} as ExecutionContext);
    expect(conflict.status).toBe(409);
  });
});
