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

  it('does not infer a package event cap from legacy responses; only an explicit admin override sets one', () => {
    expect(normalizeEntitlement({ plan: 'free', premium: false, status: 'active' })).toMatchObject({ eventLimit: null, eventLimitOverride: null, legacyPackageEventLimit: null, planName: 'Free' });
    expect(normalizeEntitlement({ plan: 'free', premium: false, status: 'active', eventLimit: 2 })).toMatchObject({ eventLimit: null, legacyPackageEventLimit: 2, planName: 'Free' });
    expect(normalizeEntitlement({ plan: 'pro', premium: false, status: 'active', eventLimit: null })).toMatchObject({ eventLimit: null, planName: 'Pro', premium: false });
    expect(normalizeEntitlement({ plan: 'premium', premium: true, status: 'active', eventLimit: null })).toMatchObject({ eventLimit: null, planName: 'Pro / Premium' });
    expect(normalizeEntitlement({ plan: 'premium', premium: true, status: 'cancelled', eventLimit: 2 })).toMatchObject({ eventLimit: null, planName: 'Free' });
    expect(normalizeEntitlement({ plan: 'free', premium: false, status: 'active', eventLimit: 3, eventLimitOverride: 3 })).toMatchObject({ eventLimit: 3, eventLimitOverride: 3, legacyPackageEventLimit: null });
    expect(normalizeEntitlement({ plan: 'free', premium: false, status: 'active', eventLimitOverride: 999999999 }).eventLimit).toBe(10000);
  });

  it('normalizes server-owned guest quotas independently from event/theme plans', () => {
    expect(normalizeEntitlement({ plan: 'free', guestProductCode: 'free', guestLimit: 999, guestUsage: 14, guestReserved: 4 }, 'server', now))
      .toMatchObject({ guestLimit: 50, guestUsage: 14, guestReserved: 4, guestRemaining: 36, guestAvailable: 32, guestQuotaUnlimited: false });
    expect(normalizeEntitlement({ guestProductCode: 'plus', guestLimit: 1500, guestUsage: 25, guestReserved: 10, guestRemaining: 1475, guestAvailable: 1465 }, 'server', now))
      .toMatchObject({ guestProductCode: 'plus', guestLimit: 1500, guestRemaining: 1475, guestAvailable: 1465 });
    for (const [guestProductCode, guestLimit] of [['starter', 200], ['basic', 350], ['standard', 850]] as const) {
      expect(normalizeEntitlement({ guestProductCode, guestLimit, guestUsage: 10 }, 'server', now))
        .toMatchObject({ guestProductCode, guestLimit, guestRemaining: guestLimit - 10 });
    }
    expect(normalizeEntitlement({ guestProductCode: 'unlimited', guestLimit: null, guestQuotaUnlimited: true, guestUsage: 50, guestReserved: 20 }, 'server', now))
      .toMatchObject({ guestProductCode: 'unlimited', guestLimit: null, guestRemaining: null, guestAvailable: null, guestQuotaUnlimited: true });
    expect(normalizeEntitlement({ guestProductCode: 'plus', guestLimit: null, guestQuotaUnlimited: true }, 'server', now))
      .toMatchObject({ guestProductCode: 'plus', guestLimit: 50, guestQuotaUnlimited: false });
  });

  it('expires cached paid guest licenses to Free 50 without mutating usage data', () => {
    const value = JSON.stringify({
      guestProductCode: 'pro', guestLimit: 3000, guestUsage: 600, guestReserved: 20,
      guestQuotaExpiresAt: '2027-03-01T00:00:00.000Z', verifiedAt: '2026-11-30T12:00:00.000Z',
    });
    expect(parseCachedEntitlement(value, now)).toMatchObject({ guestProductCode: 'pro', guestLimit: 3000, guestUsage: 600 });
    expect(parseCachedEntitlement(value, now + 8 * 86_400_000)).toMatchObject({
      guestProductCode: 'free', guestLimit: 50, guestUsage: 600, guestReserved: 0, guestRemaining: 0,
    });
  });

  it('fails closed for malformed cache and defaults missing feature flags safely', () => {
    expect(parseCachedEntitlement('{broken', now)).toBeNull();
    expect(normalizeFeatureFlags({ theme_gallery: false, premium_themes: 'yes' })).toMatchObject({ theme_gallery: false, premium_themes: true });
  });
});
