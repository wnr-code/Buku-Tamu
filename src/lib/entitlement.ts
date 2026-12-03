export type SubscriptionPlan = 'free' | 'pro' | 'premium';
export type GuestProductCode = 'free' | 'starter' | 'basic' | 'standard' | 'plus' | 'pro' | 'unlimited';

export interface Entitlement {
  plan: SubscriptionPlan;
  premium: boolean;
  status: string;
  currentPeriodEndsAt?: string;
  /** null means no package-level event cap; only an explicit account override may set one. */
  eventLimit: number | null;
  eventLimitOverride: number | null;
  /** A legacy API's unapproved package limit, retained only to surface backend/UI drift. */
  legacyPackageEventLimit: number | null;
  guestProductCode: GuestProductCode;
  /** null means unlimited attendee capacity during the server-verified guest license period. */
  guestLimit: number | null;
  guestUsage: number;
  guestReserved: number;
  guestRemaining: number | null;
  guestAvailable: number | null;
  guestQuotaExpiresAt?: string;
  guestQuotaUnlimited: boolean;
  planName: string;
  source: 'server' | 'cache' | 'demo';
  verifiedAt: string;
}

export type FeatureFlags = Record<string, boolean>;

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  theme_gallery: true,
  premium_themes: true,
  guest_export: true,
  team_management: true,
  event_creation: true,
  guest_sync: true,
  public_submissions: true,
  error_reporting: true,
};

export const FREE_ENTITLEMENT: Entitlement = {
  plan: 'free', premium: false, status: 'active', eventLimit: null, eventLimitOverride: null, legacyPackageEventLimit: null,
  guestProductCode: 'free', guestLimit: 50, guestUsage: 0, guestReserved: 0,
  guestRemaining: 50, guestAvailable: 50, guestQuotaUnlimited: false,
  planName: 'Free', source: 'demo', verifiedAt: new Date(0).toISOString(),
};

export function isSubscriptionEffective(status: string, currentPeriodEndsAt: string | undefined, now = Date.now()): boolean {
  if (!['active', 'trialing'].includes(status)) return false;
  return !currentPeriodEndsAt || new Date(currentPeriodEndsAt).getTime() > now;
}

function safeCount(value: unknown, fallback = 0): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(number) && number >= 0 ? number : fallback;
}

export function normalizeEntitlement(value: unknown, source: Entitlement['source'] = 'server', now = Date.now()): Entitlement {
  const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const plan = row.plan === 'premium' ? 'premium' : row.plan === 'pro' ? 'pro' : 'free';
  const status = typeof row.status === 'string' ? row.status : 'active';
  const currentPeriodEndsAt = typeof row.currentPeriodEndsAt === 'string' ? row.currentPeriodEndsAt : undefined;
  const premium = plan === 'premium' && row.premium === true && isSubscriptionEffective(status, currentPeriodEndsAt, now);
  const paid = (plan === 'pro' || plan === 'premium') && isSubscriptionEffective(status, currentPeriodEndsAt, now);
  // Older API versions reported Free=2 via `eventLimit`; that package cap was never approved.
  // Only a specifically named Super Admin override may limit event creation.
  const requestedOverride = typeof row.eventLimitOverride === 'number'
    && Number.isInteger(row.eventLimitOverride) && row.eventLimitOverride > 0
    ? Math.min(row.eventLimitOverride, 10000) : null;
  const legacyReportedLimit = requestedOverride === null
    ? typeof row.eventLimit === 'number' && Number.isInteger(row.eventLimit) && row.eventLimit > 0
      ? Math.min(row.eventLimit, 10000)
      : typeof row.legacyPackageEventLimit === 'number' && Number.isInteger(row.legacyPackageEventLimit) && row.legacyPackageEventLimit > 0
        ? Math.min(row.legacyPackageEventLimit, 10000) : null
    : null;
  const eventLimit = requestedOverride;

  const requestedGuestProduct = ['starter', 'basic', 'standard', 'plus', 'pro', 'unlimited'].includes(String(row.guestProductCode))
    ? row.guestProductCode as GuestProductCode : 'free';
  const guestQuotaExpiresAt = typeof row.guestQuotaExpiresAt === 'string' ? row.guestQuotaExpiresAt : undefined;
  const guestQuotaUnlimited = requestedGuestProduct === 'unlimited' && row.guestQuotaUnlimited === true && row.guestLimit === null;
  const guestLimit = guestQuotaUnlimited
    ? null
    : requestedGuestProduct === 'free' ? 50
      : typeof row.guestLimit === 'number' && Number.isInteger(row.guestLimit) && row.guestLimit > 0
        ? Math.min(row.guestLimit, 2_000_000_000) : 50;
  const guestUsage = safeCount(row.guestUsage);
  const guestReserved = safeCount(row.guestReserved);
  const requestedRemaining = row.guestRemaining === null && guestQuotaUnlimited
    ? null : safeCount(row.guestRemaining, guestLimit === null ? 0 : Math.max(0, guestLimit - guestUsage));
  const requestedAvailable = row.guestAvailable === null && guestQuotaUnlimited
    ? null : safeCount(row.guestAvailable, guestLimit === null ? 0 : Math.max(0, guestLimit - guestUsage - guestReserved));
  return {
    plan, premium, status, currentPeriodEndsAt, eventLimit, eventLimitOverride: requestedOverride,
    legacyPackageEventLimit: legacyReportedLimit,
    guestProductCode: guestQuotaUnlimited ? 'unlimited' : guestLimit === 50 && requestedGuestProduct === 'free' ? 'free' : requestedGuestProduct,
    guestLimit, guestUsage, guestReserved,
    guestRemaining: guestQuotaUnlimited ? null : Math.min(requestedRemaining ?? 0, Math.max(0, guestLimit! - guestUsage)),
    guestAvailable: guestQuotaUnlimited ? null : Math.min(requestedAvailable ?? 0, Math.max(0, guestLimit! - guestUsage - guestReserved)),
    guestQuotaExpiresAt, guestQuotaUnlimited,
    planName: paid ? (plan === 'pro' ? 'Pro' : 'Pro / Premium') : 'Free',
    source, verifiedAt: typeof row.verifiedAt === 'string' ? row.verifiedAt : new Date(now).toISOString(),
  };
}

export function parseCachedEntitlement(raw: string | undefined, now = Date.now()): Entitlement | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const normalized = normalizeEntitlement({ ...parsed, source: 'cache' }, 'cache', now);
    const verifiedAt = new Date(normalized.verifiedAt).getTime();
    // Cached paid state is provisional only; devices must revalidate at least every seven days.
    const cacheExpired = !Number.isFinite(verifiedAt) || verifiedAt > now + 5 * 60_000 || verifiedAt + 7 * 86_400_000 <= now;
    const guestExpired = normalized.guestProductCode !== 'free'
      && (cacheExpired || !normalized.guestQuotaExpiresAt || new Date(normalized.guestQuotaExpiresAt).getTime() <= now);
    const guestLimit = guestExpired ? 50 : normalized.guestLimit;
    const guestRemaining = guestLimit === null ? null : Math.max(0, guestLimit - normalized.guestUsage);
    return {
      ...normalized,
      premium: normalized.premium && !cacheExpired,
      eventLimit: cacheExpired ? null : normalized.eventLimit,
      eventLimitOverride: cacheExpired ? null : normalized.eventLimitOverride,
      guestProductCode: guestExpired ? 'free' : normalized.guestProductCode,
      guestLimit,
      guestReserved: guestExpired ? 0 : normalized.guestReserved,
      guestRemaining,
      guestAvailable: guestLimit === null ? null : Math.max(0, guestLimit - normalized.guestUsage - (guestExpired ? 0 : normalized.guestReserved)),
      guestQuotaExpiresAt: guestExpired ? undefined : normalized.guestQuotaExpiresAt,
      guestQuotaUnlimited: !guestExpired && normalized.guestQuotaUnlimited,
      planName: cacheExpired ? 'Free' : normalized.planName,
      source: 'cache',
    };
  } catch { return null; }
}

export function normalizeFeatureFlags(value: unknown): FeatureFlags {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(DEFAULT_FEATURE_FLAGS).map(([key, fallback]) => [key, typeof input[key] === 'boolean' ? input[key] : fallback]));
}
