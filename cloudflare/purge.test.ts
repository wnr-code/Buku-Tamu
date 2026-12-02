import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from './env';
import { emptyR2Prefix, purgeDueAccounts } from './purge';

const owner = '10000000-0000-4000-8000-000000000001';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function environment(bucket: Partial<R2Bucket>): Env {
  return {
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'test-placeholder-not-a-secret',
    RATE_LIMIT: {} as KVNamespace,
    APP_CONFIG: {} as KVNamespace,
    BukuTamu: bucket as R2Bucket,
  };
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

describe('account purge object verification', () => {
  it('deletes every R2 page under the exact account prefix and verifies empty', async () => {
    const deleted: string[][] = [];
    const list = vi.fn()
      .mockResolvedValueOnce({ objects: [{ key: 'bukutamu/tenants/a' }, { key: 'bukutamu/tenants/b' }], truncated: true, cursor: 'next' })
      .mockResolvedValueOnce({ objects: [{ key: 'bukutamu/tenants/c' }], truncated: false })
      .mockResolvedValueOnce({ objects: [], truncated: false });
    const remove = vi.fn(async (keys: string[]) => { deleted.push(keys); });
    const count = await emptyR2Prefix(environment({ list, delete: remove } as unknown as Partial<R2Bucket>), 'bukutamu/tenants/account/');
    expect(count).toBe(3);
    expect(deleted).toEqual([['bukutamu/tenants/a', 'bukutamu/tenants/b'], ['bukutamu/tenants/c']]);
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('completes Supabase only after R2, legacy storage, and verification calls', async () => {
    const bucket = { list: vi.fn(async () => ({ objects: [], truncated: false })), delete: vi.fn() };
    const calls: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('claim_account_deletions')) return json([{ user_id: owner, attempts: 1 }]);
      if (url.includes('/rest/v1/events?')) return json([]);
      if (url.includes('mark_account_media_purged') || url.includes('complete_account_purge') || url.includes('fail_account_purge')) return json(null);
      throw new Error(`Unexpected request ${url} ${init?.method}`);
    });
    const result = await purgeDueAccounts(environment(bucket as unknown as Partial<R2Bucket>));
    expect(result).toEqual({ claimed: 1, completed: 1, failed: 0 });
    expect(calls.findIndex((url) => url.includes('mark_account_media_purged'))).toBeGreaterThan(calls.findIndex((url) => url.includes('/rest/v1/events?')));
    expect(calls.findIndex((url) => url.includes('complete_account_purge'))).toBeGreaterThan(calls.findIndex((url) => url.includes('mark_account_media_purged')));
    expect(calls.some((url) => url.includes('fail_account_purge'))).toBe(false);
  });

  it('processes legacy media beyond the first 1,000-event page', async () => {
    const bucket = { list: vi.fn(async () => ({ objects: [], truncated: false })), delete: vi.fn() };
    const listedEventPrefixes: string[] = [];
    const eventPages: string[] = [];
    const eventUuid = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('claim_account_deletions')) return json([{ user_id: owner, attempts: 1 }]);
      if (url.includes('/rest/v1/events?')) {
        eventPages.push(url);
        const offset = Number(new URL(url).searchParams.get('offset') || 0);
        const count = offset === 0 ? 1000 : offset === 1000 ? 1 : 0;
        return json(Array.from({ length: count }, (_, index) => ({ id: eventUuid(offset + index) })));
      }
      if (url.includes('/storage/v1/object/list/event-media')) {
        const body = JSON.parse(String(init?.body)) as { prefix: string };
        listedEventPrefixes.push(body.prefix);
        return json([]);
      }
      if (url.includes('mark_account_media_purged') || url.includes('complete_account_purge') || url.includes('fail_account_purge')) return json(null);
      throw new Error(`Unexpected request ${url}`);
    });
    const result = await purgeDueAccounts(environment(bucket as unknown as Partial<R2Bucket>));
    expect(result.completed).toBe(1);
    expect(eventPages).toHaveLength(2);
    expect(new Set(listedEventPrefixes).size).toBe(1001);
    expect(listedEventPrefixes.at(-1)).toBe(`${eventUuid(1000)}/`);
  });

  it('records retry without calling Supabase data deletion when R2 verification fails', async () => {
    const bucket = { list: vi.fn(async () => { throw new Error('R2 unavailable'); }), delete: vi.fn() };
    const calls: string[] = [];
    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('claim_account_deletions')) return json([{ user_id: owner, attempts: 1 }]);
      if (url.includes('fail_account_purge')) return json(null);
      throw new Error(`Supabase must not be called before R2 verification: ${url}`);
    });
    const result = await purgeDueAccounts(environment(bucket as unknown as Partial<R2Bucket>));
    expect(result).toEqual({ claimed: 1, completed: 0, failed: 1 });
    expect(calls.some((url) => url.includes('complete_account_purge'))).toBe(false);
    expect(calls.some((url) => url.includes('mark_account_media_purged'))).toBe(false);
    expect(calls.some((url) => url.includes('fail_account_purge'))).toBe(true);
  });
});
