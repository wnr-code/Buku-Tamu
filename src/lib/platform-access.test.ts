import { describe, expect, it } from 'vitest';
import { canAccessPlatform } from './platform-access';

describe('platform workspace access', () => {
  it('keeps ordinary production users out even when a demo preview flag exists', () => {
    expect(canAccessPlatform('owner', false, true)).toBe(false);
    expect(canAccessPlatform('staff', false, true)).toBe(false);
  });

  it('allows the production platform_admin role', () => {
    expect(canAccessPlatform('platform_admin', false, false)).toBe(true);
  });

  it('does not treat an ordinary demo user as a Super Admin by default', () => {
    expect(canAccessPlatform('owner', true, false)).toBe(false);
  });

  it('requires an explicit, separate preview session for demo administration', () => {
    expect(canAccessPlatform('owner', true, true)).toBe(true);
  });

  it('denies access when no authenticated or demo user exists', () => {
    expect(canAccessPlatform(undefined, true, true)).toBe(false);
    expect(canAccessPlatform(undefined, false, false)).toBe(false);
  });
});
