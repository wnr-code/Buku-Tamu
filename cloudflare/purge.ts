import type { Env } from './env';
import { accountMediaPrefix } from './media-security';

interface DeletionJob {
  user_id: string;
  attempts: number;
}

interface LegacyStorageEntry {
  id: string | null;
  name: string;
}

function serviceUrl(env: Env, path: string): string {
  return `${env.SUPABASE_URL.replace(/\/$/, '')}${path}`;
}

async function serviceRequest(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(serviceUrl(env, path), {
    ...init,
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
}

async function rpc(env: Env, name: string, payload: Record<string, unknown>): Promise<Response> {
  return serviceRequest(env, `/rest/v1/rpc/${name}`, { method: 'POST', body: JSON.stringify(payload) });
}

export async function emptyR2Prefix(env: Env, prefix: string): Promise<number> {
  if (!env.BukuTamu) throw new Error('R2_BINDING_MISSING');
  let cursor: string | undefined;
  let deleted = 0;
  do {
    const page = await env.BukuTamu.list({ prefix, cursor, limit: 1000 });
    const keys = page.objects.map((object) => object.key);
    if (keys.length) {
      await env.BukuTamu.delete(keys);
      deleted += keys.length;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const verification = await env.BukuTamu.list({ prefix, limit: 1 });
  if (verification.objects.length !== 0) throw new Error('R2_VERIFICATION_FAILED');
  return deleted;
}

async function listLegacyFiles(env: Env, prefix: string): Promise<string[]> {
  const files: string[] = [];
  let offset = 0;
  for (;;) {
    const response = await serviceRequest(env, '/storage/v1/object/list/event-media', {
      method: 'POST',
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (response.status === 404) return [];
    if (!response.ok) throw new Error('LEGACY_STORAGE_LIST_FAILED');
    const entries = await response.json() as LegacyStorageEntry[];
    for (const entry of entries) {
      if (entry.id === null) files.push(...await listLegacyFiles(env, `${prefix}${entry.name}/`));
      else files.push(`${prefix}${entry.name}`);
    }
    if (entries.length < 1000) return files;
    offset += entries.length;
  }
}

export async function emptyLegacySupabaseEventMedia(env: Env, eventId: string): Promise<number> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventId)) throw new Error('INVALID_EVENT_UUID');
  const keys = await listLegacyFiles(env, `${eventId}/`);
  for (let index = 0; index < keys.length; index += 1000) {
    const remove = await serviceRequest(env, '/storage/v1/object/event-media', {
      method: 'DELETE', body: JSON.stringify({ prefixes: keys.slice(index, index + 1000) }),
    });
    if (!remove.ok) throw new Error('LEGACY_STORAGE_DELETE_FAILED');
  }
  const remaining = await listLegacyFiles(env, `${eventId}/`);
  if (remaining.length) throw new Error('LEGACY_STORAGE_VERIFICATION_FAILED');
  return keys.length;
}

/** Remove files created by the former Supabase Storage integration as well. */
export async function emptyLegacySupabaseMedia(env: Env, ownerId: string): Promise<number> {
  let deleted = 0;
  let offset = 0;
  for (;;) {
    const response = await serviceRequest(env, `/rest/v1/events?owner_id=eq.${ownerId}&select=id&order=id.asc&limit=1000&offset=${offset}`);
    if (!response.ok) throw new Error('LEGACY_EVENT_LIST_FAILED');
    const events = await response.json() as Array<{ id: string }>;
    for (const event of events) deleted += await emptyLegacySupabaseEventMedia(env, event.id);
    if (events.length < 1000) return deleted;
    offset += events.length;
  }
}

export interface PurgeSummary {
  claimed: number;
  completed: number;
  failed: number;
}

export async function purgeDueAccounts(env: Env, limit = 10): Promise<PurgeSummary> {
  const claim = await rpc(env, 'claim_account_deletions', { p_limit: limit });
  if (!claim.ok) throw new Error('DELETION_CLAIM_FAILED');
  const jobs = await claim.json() as DeletionJob[];
  const summary: PurgeSummary = { claimed: jobs.length, completed: 0, failed: 0 };
  for (const job of jobs) {
    try {
      // Never delete the database before every object store has been verified empty.
      await emptyR2Prefix(env, accountMediaPrefix(job.user_id));
      await emptyLegacySupabaseMedia(env, job.user_id);
      const verified = await rpc(env, 'mark_account_media_purged', { p_user_id: job.user_id });
      if (!verified.ok) throw new Error('MEDIA_VERIFICATION_NOT_RECORDED');
      const completed = await rpc(env, 'complete_account_purge', { p_user_id: job.user_id });
      if (!completed.ok) throw new Error('SUPABASE_PURGE_FAILED');
      summary.completed += 1;
    } catch {
      summary.failed += 1;
      // Retry is recorded without storing response bodies, secrets, or personal data.
      await rpc(env, 'fail_account_purge', { p_user_id: job.user_id, p_error_code: 'PURGE_INCOMPLETE' }).catch(() => undefined);
    }
  }
  return summary;
}
