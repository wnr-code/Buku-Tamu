export const R2_PREFIX = 'bukutamu/tenants/';
export const MAX_MEDIA_BYTES = 2 * 1024 * 1024;
export const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type MediaType = typeof MEDIA_TYPES[number];

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const KEY_PATTERN = new RegExp(`^bukutamu/tenants/(${UUID})/events/(${UUID})/(cover|profiles/(${UUID}))/[0-9a-f-]{36}\\.(jpg|png|webp)$`, 'i');

export interface ParsedMediaKey {
  ownerId: string;
  eventId: string;
  kind: 'cover' | 'profile';
  profileId?: string;
}

export function accountMediaPrefix(ownerId: string): string {
  if (!new RegExp(`^${UUID}$`, 'i').test(ownerId)) throw new Error('Invalid account UUID');
  return `${R2_PREFIX}${ownerId}/`;
}

export function eventMediaPrefix(ownerId: string, eventId: string): string {
  if (!new RegExp(`^${UUID}$`, 'i').test(eventId)) throw new Error('Invalid event UUID');
  return `${accountMediaPrefix(ownerId)}events/${eventId}/`;
}

export function parseMediaKey(key: string): ParsedMediaKey | null {
  const match = KEY_PATTERN.exec(key);
  if (!match) return null;
  return {
    ownerId: match[1].toLowerCase(),
    eventId: match[2].toLowerCase(),
    kind: match[3] === 'cover' ? 'cover' : 'profile',
    profileId: match[4]?.toLowerCase(),
  };
}

export function createMediaKey(ownerId: string, eventId: string, target: { kind: 'cover' } | { kind: 'profile'; profileId: string }, extension: string, objectId: string): string {
  const folder = target.kind === 'cover' ? 'cover' : `profiles/${target.profileId}`;
  const key = `${R2_PREFIX}${ownerId}/events/${eventId}/${folder}/${objectId}.${extension}`;
  if (!parseMediaKey(key)) throw new Error('Invalid media key components');
  return key;
}

export function mediaExtension(contentType: MediaType): 'jpg' | 'png' | 'webp' {
  if (contentType === 'image/png') return 'png';
  if (contentType === 'image/webp') return 'webp';
  return 'jpg';
}

export function validateImageBytes(contentType: string, bytes: ArrayBuffer): { contentType: MediaType; byteLength: number } {
  if (!MEDIA_TYPES.includes(contentType as MediaType)) throw new Error('Gunakan JPG, PNG, atau WebP.');
  if (bytes.byteLength < 12 || bytes.byteLength > MAX_MEDIA_BYTES) throw new Error('Ukuran foto harus antara 12 byte dan 2 MiB.');
  const view = new Uint8Array(bytes);
  const jpeg = contentType === 'image/jpeg' && view[0] === 0xff && view[1] === 0xd8 && view[2] === 0xff;
  const png = contentType === 'image/png' && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => view[index] === value);
  const webp = contentType === 'image/webp'
    && String.fromCharCode(...view.slice(0, 4)) === 'RIFF'
    && String.fromCharCode(...view.slice(8, 12)) === 'WEBP';
  if (!jpeg && !png && !webp) throw new Error('Isi file tidak sesuai dengan format foto yang dinyatakan.');
  return { contentType: contentType as MediaType, byteLength: bytes.byteLength };
}
