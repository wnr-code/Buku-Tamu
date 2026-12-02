export type SubscriptionPlan = 'free' | 'pro' | 'premium';

export interface Entitlement {
  plan: SubscriptionPlan;
  premium: boolean;
  status: string;
  currentPeriodEndsAt?: string;
  /** null means unlimited; paid state is always decided by the server. */
  eventLimit: number | null;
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
  plan: 'free', premium: false, status: 'active', eventLimit: 2, planName: 'Free', source: 'demo', verifiedAt: new Date(0).toISOString(),
};

export function isSubscriptionEffective(status: string, currentPeriodEndsAt: string | undefined, now = Date.now()): boolean {
  if (!['active', 'trialing'].includes(status)) return false;
  return !currentPeriodEndsAt || new Date(currentPeriodEndsAt).getTime() > now;
}

export function normalizeEntitlement(value: unknown, source: Entitlement['source'] = 'server', now = Date.now()): Entitlement {
  const row = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const plan = row.plan === 'premium' ? 'premium' : row.plan === 'pro' ? 'pro' : 'free';
  const status = typeof row.status === 'string' ? row.status : 'active';
  const currentPeriodEndsAt = typeof row.currentPeriodEndsAt === 'string' ? row.currentPeriodEndsAt : undefined;
  const premium = plan === 'premium' && row.premium === true && isSubscriptionEffective(status, currentPeriodEndsAt, now);
  const paid = (plan === 'pro' || plan === 'premium') && isSubscriptionEffective(status, currentPeriodEndsAt, now);
  const requestedLimit = typeof row.eventLimit === 'number' && Number.isInteger(row.eventLimit) && row.eventLimit > 0 ? Math.min(row.eventLimit, 10000) : 2;
  const eventLimit = paid && row.eventLimit === null ? null : requestedLimit;
  return { plan, premium, status, currentPeriodEndsAt, eventLimit, planName: paid ? (plan === 'pro' ? 'Pro' : 'Pro / Premium') : 'Free', source, verifiedAt: typeof row.verifiedAt === 'string' ? row.verifiedAt : new Date(now).toISOString() };
}

export function parseCachedEntitlement(raw: string | undefined, now = Date.now()): Entitlement | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const normalized = normalizeEntitlement({ ...parsed, source: 'cache' }, 'cache', now);
    const verifiedAt = new Date(normalized.verifiedAt).getTime();
    // Indefinite subscriptions still require periodic online revalidation; never trust a cache forever.
    const cacheExpired = !normalized.currentPeriodEndsAt && (!Number.isFinite(verifiedAt) || verifiedAt > now + 5 * 60_000 || verifiedAt + 7 * 86_400_000 <= now);
    return { ...normalized, premium: normalized.premium && !cacheExpired, eventLimit: cacheExpired ? 2 : normalized.eventLimit, planName: cacheExpired ? 'Free' : normalized.planName, source: 'cache' };
  } catch { return null; }
}

export function normalizeFeatureFlags(value: unknown): FeatureFlags {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return Object.fromEntries(Object.entries(DEFAULT_FEATURE_FLAGS).map(([key, fallback]) => [key, typeof input[key] === 'boolean' ? input[key] : fallback]));
}
