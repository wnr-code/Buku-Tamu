import type { Env } from './env';

export type PaymentProvider = 'trakteer' | 'xendit' | 'midtrans' | 'google_play';

export function paymentProviderRuntime(env: Env): Record<PaymentProvider, { configured: boolean; checkoutImplemented: boolean }> {
  return {
    trakteer: { configured: Boolean(env.TRAKTEER_WEBHOOK_TOKEN && env.TRAKTEER_WEBHOOK_TOKEN.length >= 16), checkoutImplemented: false },
    xendit: { configured: Boolean(env.XENDIT_SECRET_KEY && env.XENDIT_WEBHOOK_TOKEN), checkoutImplemented: false },
    midtrans: { configured: Boolean(env.MIDTRANS_SERVER_KEY && env.MIDTRANS_SIGNATURE_SECRET_KEY), checkoutImplemented: false },
    google_play: { configured: Boolean(env.GOOGLE_PLAY_PACKAGE_NAME && env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON), checkoutImplemented: false },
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
