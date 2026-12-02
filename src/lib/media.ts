import type { SupabaseClient } from '@supabase/supabase-js';
import { db } from './db';
import { workerApiError, workerApiFetch } from './supabase';
import type { EventItem } from '../types';

export const MAX_MEDIA_BYTES = 2 * 1024 * 1024;
export const ALLOWED_MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export async function storeMediaFile(file: File, ownerId: string, eventId = 'pending') {
  if (!ALLOWED_MEDIA_TYPES.includes(file.type)) throw new Error('Gunakan foto berformat JPG, PNG, atau WebP.');
  if (file.size > MAX_MEDIA_BYTES) throw new Error('Ukuran foto maksimal 2 MB.');
  const id = crypto.randomUUID();
  await db.media.add({ id, ownerId, eventId, blob: file, createdAt: new Date().toISOString() });
  return { id, url: URL.createObjectURL(file) };
}

function isDirectUrl(path: string): boolean {
  return path.startsWith('/') || path.startsWith('blob:') || path.startsWith('https://') || path.startsWith('http://');
}

export function shouldUseLocalMedia(currentPath: string | undefined, cachedRemotePath: string | undefined, hasRemoteClient: boolean): boolean {
  return !hasRemoteClient || !currentPath || isDirectUrl(currentPath) || currentPath === cachedRemotePath;
}

async function resolveRemoteUrl(client: SupabaseClient, path?: string): Promise<string | undefined> {
  if (!path || isDirectUrl(path)) return path;
  if (!navigator.onLine) return undefined;
  if (path.startsWith('bukutamu/tenants/')) {
    const response = await workerApiFetch(`/media/${path.split('/').map(encodeURIComponent).join('/')}`, {}, client);
    if (!response.ok) return undefined;
    return URL.createObjectURL(await response.blob());
  }
  // Read-only compatibility for objects created before the R2 migration.
  const { data } = await client.storage.from('event-media').createSignedUrl(path, 3600);
  return data?.signedUrl;
}

/** Prefer matching local Blobs for offline use, but never hide a newer remote R2 path. */
export async function resolveEventMedia(items: EventItem[], client: SupabaseClient | null): Promise<void> {
  for (const item of items) {
    if (item.photoMediaId) {
      const media = await db.media.get(item.photoMediaId);
      if (media && shouldUseLocalMedia(item.photoUrl, media.remotePath, Boolean(client))) item.photoUrl = URL.createObjectURL(media.blob);
      else if (client && item.photoUrl) item.photoUrl = await resolveRemoteUrl(client, item.photoUrl);
    } else if (client && item.photoUrl) item.photoUrl = await resolveRemoteUrl(client, item.photoUrl);
    for (const profile of item.profiles) {
      if (profile.photoMediaId) {
        const media = await db.media.get(profile.photoMediaId);
        if (media && shouldUseLocalMedia(profile.photoUrl, media.remotePath, Boolean(client))) profile.photoUrl = URL.createObjectURL(media.blob);
        else if (client && profile.photoUrl) profile.photoUrl = await resolveRemoteUrl(client, profile.photoUrl);
      } else if (client && profile.photoUrl) profile.photoUrl = await resolveRemoteUrl(client, profile.photoUrl);
    }
  }
}

export async function uploadMediaToR2(
  client: SupabaseClient,
  eventId: string,
  mediaId: string,
  target: { kind: 'cover' } | { kind: 'profile'; profileId: string },
): Promise<{ path: string; previousObjectDeleted: boolean }> {
  const media = await db.media.get(mediaId);
  if (!media) throw new Error('File foto lokal tidak ditemukan. Pilih foto kembali.');
  if (!ALLOWED_MEDIA_TYPES.includes(media.blob.type) || media.blob.size > MAX_MEDIA_BYTES) throw new Error('Format atau ukuran foto tidak valid.');
  const targetPath = target.kind === 'cover' ? 'cover' : `profiles/${target.profileId}`;
  const response = await workerApiFetch(`/media/events/${eventId}/${targetPath}`, {
    method: 'POST', headers: { 'Content-Type': media.blob.type }, body: media.blob,
  }, client);
  if (!response.ok) throw await workerApiError(response, 'Upload foto ke R2 gagal.');
  const result = await response.json() as { path: string; previousObjectDeleted?: boolean };
  await db.media.update(mediaId, { eventId, remotePath: result.path });
  return { path: result.path, previousObjectDeleted: result.previousObjectDeleted !== false };
}

export async function deleteMediaOnWorker(client: SupabaseClient, eventId: string, path: string): Promise<void> {
  const response = await workerApiFetch('/media', {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventId, path }),
  }, client);
  if (!response.ok) throw await workerApiError(response, 'Foto belum dapat dihapus dari object storage.');
}
