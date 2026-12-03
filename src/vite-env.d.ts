/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_PUBLIC_API_URL?: string;
  /** Use "production" for real-data builds or "demo" for an intentional local preview. */
  readonly VITE_APP_MODE?: 'demo' | 'production';
  readonly VITE_DEV_API_ORIGIN?: string;
  /** Enable only after the Supabase Google provider and Android redirect are configured. */
  readonly VITE_GOOGLE_ANDROID_LOGIN_ENABLED?: 'true' | 'false';
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
