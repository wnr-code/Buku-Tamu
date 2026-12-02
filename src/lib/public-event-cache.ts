import type { PublicEventPayload } from '../types';

const PREFIX = 'bukutamu.public-event.';
const INDEX_KEY = `${PREFIX}index`;
const MAX_AGE = 7 * 86_400_000;
const MAX_EVENTS = 10;

interface CacheEnvelope { cachedAt: number; payload: PublicEventPayload }

function validPayload(value: unknown): value is PublicEventPayload {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<PublicEventPayload>;
  return typeof item.id === 'string' && typeof item.name === 'string' && typeof item.type === 'string'
    && typeof item.startsAt === 'string' && typeof item.selfServiceEnabled === 'boolean' && Array.isArray(item.profiles);
}

export function readPublicEventCache(slug: string, storage: Storage = localStorage, now = Date.now()): PublicEventPayload | null {
  try {
    const envelope = JSON.parse(storage.getItem(`${PREFIX}${slug}`) || 'null') as CacheEnvelope | null;
    if (!envelope || !Number.isFinite(envelope.cachedAt) || envelope.cachedAt > now + 5 * 60_000
      || now - envelope.cachedAt > MAX_AGE || !validPayload(envelope.payload)) return null;
    return envelope.payload;
  } catch { return null; }
}

export function writePublicEventCache(slug: string, payload: PublicEventPayload, storage: Storage = localStorage): void {
  if (!validPayload(payload)) return;
  try {
    const key = `${PREFIX}${slug}`;
    storage.setItem(key, JSON.stringify({ cachedAt: Date.now(), payload } satisfies CacheEnvelope));
    const previous = JSON.parse(storage.getItem(INDEX_KEY) || '[]') as unknown;
    const keys = [key, ...(Array.isArray(previous) ? previous.filter((item): item is string => typeof item === 'string' && item.startsWith(PREFIX) && item !== INDEX_KEY) : [])]
      .filter((item, index, all) => all.indexOf(item) === index);
    for (const expiredKey of keys.slice(MAX_EVENTS)) storage.removeItem(expiredKey);
    storage.setItem(INDEX_KEY, JSON.stringify(keys.slice(0, MAX_EVENTS)));
  } catch { /* Public metadata caching is optional and never blocks the form. */ }
}

export function removePublicEventCache(slug: string, storage: Storage = localStorage): void {
  try {
    const key = `${PREFIX}${slug}`;
    storage.removeItem(key);
    const previous = JSON.parse(storage.getItem(INDEX_KEY) || '[]') as unknown;
    if (Array.isArray(previous)) storage.setItem(INDEX_KEY, JSON.stringify(previous.filter((item) => item !== key)));
  } catch { /* Ignore storage restrictions. */ }
}
