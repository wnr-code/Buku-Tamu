export const HEALTH_SERVICE_KEYS = ['postgres', 'auth', 'worker', 'storage', 'config', 'rateLimit'] as const;
export type HealthServiceKey = typeof HEALTH_SERVICE_KEYS[number];

export interface ServiceHealth {
  operational: boolean;
  latencyMs: number;
}

export interface PlatformHealth {
  ok: boolean;
  checkedAt: string;
  services: Record<HealthServiceKey, ServiceHealth>;
}

export function parsePlatformHealth(value: unknown): PlatformHealth | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (typeof input.ok !== 'boolean' || typeof input.checkedAt !== 'string' || !Number.isFinite(Date.parse(input.checkedAt))) return null;
  if (!input.services || typeof input.services !== 'object' || Array.isArray(input.services)) return null;
  const source = input.services as Record<string, unknown>;
  const services = {} as Record<HealthServiceKey, ServiceHealth>;
  for (const key of HEALTH_SERVICE_KEYS) {
    const candidate = source[key];
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
    const service = candidate as Record<string, unknown>;
    if (typeof service.operational !== 'boolean' || typeof service.latencyMs !== 'number'
      || !Number.isFinite(service.latencyMs) || service.latencyMs < 0) return null;
    services[key] = { operational: service.operational, latencyMs: Math.round(service.latencyMs) };
  }
  const calculatedOk = HEALTH_SERVICE_KEYS.every((key) => services[key].operational);
  return { ok: input.ok && calculatedOk, checkedAt: input.checkedAt, services };
}
