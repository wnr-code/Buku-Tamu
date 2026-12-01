export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  ALLOWED_ORIGINS?: string;
  TURNSTILE_SECRET_KEY?: string;
  ERROR_REPORTER_SECRET?: string;
  GITHUB_ISSUE_TOKEN?: string;
  GITHUB_ISSUE_OWNER?: string;
  GITHUB_ISSUE_REPO?: string;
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
