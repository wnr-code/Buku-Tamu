import { describe, expect, it } from 'vitest';
import { readPublicEventCache, removePublicEventCache, writePublicEventCache } from './public-event-cache';
import type { PublicEventPayload } from '../types';

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return Array.from(this.values.keys())[index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

const payload: PublicEventPayload = {
  id: 'event-id', name: 'Acara Cache', type: 'Acara formal', organizer: 'Penyelenggara', startsAt: '2026-12-01T10:00:00Z',
  location: 'Tasikmalaya', description: '', status: 'active', selfServiceEnabled: true, themeId: 'clean-ivory', profiles: [],
};

describe('public event offline metadata cache', () => {
  it('round-trips only public event metadata', () => {
    const storage = new MemoryStorage();
    writePublicEventCache('acara-cache', payload, storage);
    expect(readPublicEventCache('acara-cache', storage)).toMatchObject({ id: 'event-id', themeId: 'clean-ivory' });
    expect(JSON.stringify(storage)).not.toContain('guestName');
  });

  it('expires cache after seven days and rejects malformed payloads', () => {
    const storage = new MemoryStorage();
    writePublicEventCache('acara-cache', payload, storage);
    expect(readPublicEventCache('acara-cache', storage, Date.now() + 8 * 86_400_000)).toBeNull();
    storage.setItem('bukutamu.public-event.broken', '{broken');
    expect(readPublicEventCache('broken', storage)).toBeNull();
  });

  it('evicts the oldest entries beyond ten cached events', () => {
    const storage = new MemoryStorage();
    for (let index = 0; index < 12; index += 1) writePublicEventCache(`event-${index}`, payload, storage);
    expect(storage.getItem('bukutamu.public-event.event-0')).toBeNull();
    expect(storage.getItem('bukutamu.public-event.event-1')).toBeNull();
    expect(readPublicEventCache('event-11', storage)).not.toBeNull();
  });

  it('supports explicit removal after an authoritative 403/404', () => {
    const storage = new MemoryStorage();
    writePublicEventCache('acara-cache', payload, storage);
    removePublicEventCache('acara-cache', storage);
    expect(readPublicEventCache('acara-cache', storage)).toBeNull();
  });
});
