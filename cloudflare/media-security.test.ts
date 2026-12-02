import { describe, expect, it } from 'vitest';
import { accountMediaPrefix, createMediaKey, eventMediaPrefix, parseMediaKey, validateImageBytes } from './media-security';

const owner = '10000000-0000-4000-8000-000000000001';
const event = '20000000-0000-4000-8000-000000000002';
const profile = '30000000-0000-4000-8000-000000000003';
const object = '40000000-0000-4000-8000-000000000004';

describe('R2 media key security', () => {
  it('creates and parses only tenant-scoped cloud/bukutamu keys', () => {
    const key = createMediaKey(owner, event, { kind: 'profile', profileId: profile }, 'webp', object);
    expect(key).toBe(`bukutamu/tenants/${owner}/events/${event}/profiles/${profile}/${object}.webp`);
    expect(parseMediaKey(key)).toEqual({ ownerId: owner, eventId: event, kind: 'profile', profileId: profile });
    expect(accountMediaPrefix(owner)).toBe(`bukutamu/tenants/${owner}/`);
    expect(eventMediaPrefix(owner, event)).toBe(`bukutamu/tenants/${owner}/events/${event}/`);
  });

  it('rejects traversal, wrong roots, and malformed identifiers', () => {
    expect(parseMediaKey(`cloud/bukutamu/tenants/${owner}/events/${event}/cover/${object}.jpg`)).toBeNull();
    expect(parseMediaKey(`bukutamu/tenants/${owner}/events/${event}/cover/../../other.jpg`)).toBeNull();
    expect(parseMediaKey(`bukutamu/tenants/not-a-uuid/events/${event}/cover/${object}.jpg`)).toBeNull();
    expect(() => accountMediaPrefix('owner@example.com')).toThrow('Invalid account UUID');
  });
});

describe('image content validation', () => {
  it('accepts matching JPEG, PNG, and WebP signatures', () => {
    expect(validateImageBytes('image/jpeg', new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]).buffer).contentType).toBe('image/jpeg');
    expect(validateImageBytes('image/png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).buffer).contentType).toBe('image/png');
    expect(validateImageBytes('image/webp', new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]).buffer).contentType).toBe('image/webp');
  });

  it('rejects MIME spoofing, unsupported files, and oversized bodies', () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]).buffer;
    expect(() => validateImageBytes('image/png', bytes)).toThrow('Isi file tidak sesuai');
    expect(() => validateImageBytes('text/html', bytes)).toThrow('Gunakan JPG');
    expect(() => validateImageBytes('image/jpeg', new ArrayBuffer(2 * 1024 * 1024 + 1))).toThrow('2 MiB');
  });
});
