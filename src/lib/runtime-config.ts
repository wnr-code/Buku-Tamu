import production from '../../config/public-runtime.json';

export interface RuntimeConfigInput {
  mode?: string;
  nativeAndroid: boolean;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  publicApiUrl?: string;
}

/**
 * These values are public client configuration, never server credentials.
 * Native builds default to production instead of silently seeding demo data.
 * An unconfigured Web build keeps the explicit local preview/demo behaviour.
 */
export function resolveRuntimeConfig(input: RuntimeConfigInput) {
  const explicitProduction = input.mode === 'production';
  const explicitDemo = input.mode === 'demo';
  const useProductionDefaults = explicitProduction || (input.nativeAndroid && !explicitDemo);
  const supabaseUrl = input.supabaseUrl?.trim() || (useProductionDefaults ? production.supabaseUrl : '');
  const supabaseAnonKey = input.supabaseAnonKey?.trim() || (useProductionDefaults ? production.supabaseAnonKey : '');
  return {
    supabaseUrl,
    supabaseAnonKey,
    publicApiUrl: (input.publicApiUrl?.trim() || (input.nativeAndroid && !explicitDemo ? production.nativePublicApiUrl : '')).replace(/\/$/, ''),
    isSupabaseConfigured: Boolean(supabaseUrl && supabaseAnonKey),
  };
}
