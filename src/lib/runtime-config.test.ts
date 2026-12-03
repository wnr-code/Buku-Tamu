import { describe, expect, it } from 'vitest';
import production from '../../config/public-runtime.json';
import { buildWorkerApiUrl, resolveRuntimeConfig } from './runtime-config';

describe('public runtime configuration', () => {
  it('keeps an unconfigured Web preview in explicit demo mode', () => {
    expect(resolveRuntimeConfig({ nativeAndroid: false })).toMatchObject({ isSupabaseConfigured: false, supabaseUrl: '', publicApiUrl: '' });
  });

  it('never silently turns the default Android build into a demo', () => {
    expect(resolveRuntimeConfig({ nativeAndroid: true })).toEqual({
      supabaseUrl: production.supabaseUrl,
      supabaseAnonKey: production.supabaseAnonKey,
      publicApiUrl: production.nativePublicApiUrl,
      isSupabaseConfigured: true,
    });
  });

  it('supports an intentional native demo without contacting production', () => {
    expect(resolveRuntimeConfig({ nativeAndroid: true, mode: 'demo' })).toMatchObject({ isSupabaseConfigured: false, publicApiUrl: '' });
  });

  it('uses real-data defaults for an explicitly production Web build but keeps same-origin API routing', () => {
    expect(resolveRuntimeConfig({ nativeAndroid: false, mode: 'production' })).toMatchObject({
      isSupabaseConfigured: true, supabaseUrl: production.supabaseUrl, publicApiUrl: '',
    });
    expect(buildWorkerApiUrl('', '/payments/catalog')).toBe('/api/payments/catalog');
  });

  it('routes the native package catalog to the Worker path exactly once', () => {
    const runtime = resolveRuntimeConfig({ nativeAndroid: true });
    expect(buildWorkerApiUrl(runtime.publicApiUrl, '/payments/catalog'))
      .toBe(`${production.nativePublicApiUrl}/api/payments/catalog`);
    expect(buildWorkerApiUrl('https://api.example.com/', 'payments/catalog'))
      .toBe('https://api.example.com/api/payments/catalog');
  });

  it('allows public environment configuration to override defaults', () => {
    expect(resolveRuntimeConfig({
      nativeAndroid: true, mode: 'production', supabaseUrl: ' https://example.supabase.co ',
      supabaseAnonKey: 'sb_publishable_example', publicApiUrl: 'https://api.example.com/',
    })).toMatchObject({ supabaseUrl: 'https://example.supabase.co', supabaseAnonKey: 'sb_publishable_example', publicApiUrl: 'https://api.example.com' });
  });

  it('contains only a publishable client key, never a service-role or secret key', () => {
    expect(production.supabaseAnonKey.startsWith('sb_publishable_')).toBe(true);
    expect(JSON.stringify(production)).not.toMatch(/service_role|sb_secret_|SUPABASE_SERVICE_ROLE_KEY/);
  });
});
