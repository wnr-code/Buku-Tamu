import { describe, expect, it } from 'vitest';
import { HEALTH_SERVICE_KEYS, parsePlatformHealth } from './health';

function healthPayload() {
  return {
    ok: true,
    checkedAt: '2026-12-02T12:00:00.000Z',
    services: Object.fromEntries(HEALTH_SERVICE_KEYS.map((key) => [key, { operational: true, latencyMs: 12.4 }])),
  };
}

describe('platform health payload', () => {
  it('accepts a complete real probe result and derives a fail-closed summary', () => {
    expect(parsePlatformHealth(healthPayload())).toMatchObject({ ok: true, services: { postgres: { operational: true, latencyMs: 12 } } });
    const degraded = healthPayload();
    degraded.services.auth = { operational: false, latencyMs: 4000 };
    expect(parsePlatformHealth(degraded)).toMatchObject({ ok: false, services: { auth: { operational: false } } });
    expect(parsePlatformHealth({ ...degraded, ok: true })?.ok).toBe(false);
  });

  it('rejects partial or malformed service data instead of displaying a false healthy state', () => {
    const missing = healthPayload() as any;
    delete missing.services.storage;
    expect(parsePlatformHealth(missing)).toBeNull();
    expect(parsePlatformHealth({ ...healthPayload(), checkedAt: 'invalid' })).toBeNull();
    expect(parsePlatformHealth(null)).toBeNull();
  });
});
