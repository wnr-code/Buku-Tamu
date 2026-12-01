/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_PUBLIC_API_URL?: string;
  /** Build-time secret for signed Android/internal builds only; never expose it on public web/PWA builds. */
  readonly VITE_ERROR_REPORTER_SECRET?: string;
  readonly VITE_DEV_API_ORIGIN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
