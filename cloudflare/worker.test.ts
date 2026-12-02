import { beforeEach, describe, expect, it, vi } from 'vitest';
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

beforeEach(() => { vi.stubGlobal('fetch', vi.fn()); });

describe('authenticated Worker contracts', () => {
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
  });

  it('accepts a public submission with matching replay IDs and a structured purpose', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input); requests.push({ url, init });
      if (url.endsWith('/rest/v1/rpc/is_feature_enabled')) return json(true);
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
