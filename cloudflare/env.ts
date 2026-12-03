export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  ALLOWED_ORIGINS?: string;
  TURNSTILE_SECRET_KEY?: string;
  GITHUB_ISSUE_TOKEN?: string;
  GITHUB_ISSUE_OWNER?: string;
  GITHUB_ISSUE_REPO?: string;
  GOOGLE_PLAY_PACKAGE_NAME?: string;
  GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?: string;
  /** Operator acknowledgement after Developer API access, internal-test purchase, and active catalog entries are verified. */
  GOOGLE_PLAY_CONFIG_VERIFIED?: string;
  RATE_LIMIT: KVNamespace;
  APP_CONFIG: KVNamespace;
  BukuTamu: R2Bucket;
}

export interface RuntimeConfig {
  publicFormEnabled: boolean;
}

export async function getRuntimeConfig(env: Env): Promise<RuntimeConfig> {
  if (!env.APP_CONFIG) return { publicFormEnabled: false };
  const value = await env.APP_CONFIG.get('config:public', 'json') as Partial<RuntimeConfig> | null;
  return { publicFormEnabled: value?.publicFormEnabled !== false };
}
