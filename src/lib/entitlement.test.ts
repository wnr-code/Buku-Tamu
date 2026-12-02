import { describe, expect, it } from 'vitest';
import { normalizeEntitlement, normalizeFeatureFlags, parseCachedEntitlement } from './entitlement';

const now = Date.parse('2026-12-01T12:00:00.000Z');

describe('server entitlement normalization', () => {
  it('supports Free, Pro, and Premium while only Premium unlocks premium themes', () => {
    expect(normalizeEntitlement({ plan: 'free', premium: false, status: 'active' }).premium).toBe(false);
    expect(normalizeEntitlement({ plan: 'pro', premium: false, status: 'active' })).toMatchObject({ plan: 'pro', premium: false });
    expect(normalizeEntitlement({ plan: 'premium', premium: true, status: 'active' }).premium).toBe(true);
  });

  it('rejects forged or expired frontend entitlement claims', () => {
    expect(normalizeEntitlement({ plan: 'premium', premium: 'true', status: 'active' }, 'server', now).premium).toBe(false);
    expect(normalizeEntitlement({ plan: 'premium', premium: true, status: 'cancelled' }, 'server', now).premium).toBe(false);
    expect(normalizeEntitlement({ plan: 'premium', premium: true, status: 'active', currentPeriodEndsAt: '2026-11-30T23:59:59Z' }, 'server', now).premium).toBe(false);
  });

  it('permits a recent offline cache but expires indefinite Premium cache after seven days', () => {
    const value = JSON.stringify({ plan: 'premium', premium: true, status: 'active', verifiedAt: '2026-11-30T12:00:00.000Z' });
    expect(parseCachedEntitlement(value, now)?.premium).toBe(true);
    expect(parseCachedEntitlement(value, now + 8 * 86_400_000)?.premium).toBe(false);
  });

  it('enforces two Free events and only accepts unlimited paid quota from a null server value', () => {
    expect(normalizeEntitlement({ plan: 'free', premium: false, status: 'active', eventLimit: 2 })).toMatchObject({ eventLimit: 2, planName: 'Free' });
    expect(normalizeEntitlement({ plan: 'pro', premium: false, status: 'active', eventLimit: null })).toMatchObject({ eventLimit: null, planName: 'Pro', premium: false });
    expect(normalizeEntitlement({ plan: 'premium', premium: true, status: 'active', eventLimit: null })).toMatchObject({ eventLimit: null, planName: 'Pro / Premium' });
    expect(normalizeEntitlement({ plan: 'premium', premium: true, status: 'cancelled', eventLimit: null })).toMatchObject({ eventLimit: 2, planName: 'Free' });
    expect(normalizeEntitlement({ plan: 'free', premium: false, status: 'active', eventLimit: 999999999 }).eventLimit).toBe(10000);
  });

  it('fails closed for malformed cache and defaults missing feature flags safely', () => {
    expect(parseCachedEntitlement('{broken', now)).toBeNull();
    expect(normalizeFeatureFlags({ theme_gallery: false, premium_themes: 'yes' })).toMatchObject({ theme_gallery: false, premium_themes: true });
  });
});
