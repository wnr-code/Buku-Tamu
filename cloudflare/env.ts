export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  ALLOWED_ORIGINS?: string;
  TURNSTILE_SECRET_KEY?: string;
  GITHUB_ISSUE_TOKEN?: string;
  GITHUB_ISSUE_OWNER?: string;
  GITHUB_ISSUE_REPO?: string;
  TRAKTEER_WEBHOOK_TOKEN?: string;
  XENDIT_SECRET_KEY?: string;
  XENDIT_WEBHOOK_TOKEN?: string;
  MIDTRANS_SERVER_KEY?: string;
  MIDTRANS_SIGNATURE_SECRET_KEY?: string;
  /** Old Signature Secret Key accepted temporarily while Midtrans retries pre-rotation notifications. */
  MIDTRANS_SIGNATURE_PREVIOUS_SECRET_KEY?: string;
  /** Non-secret deployment setting. Must be exactly `sandbox` or `production`; unset is fail-closed. */
  MIDTRANS_ENVIRONMENT?: string;
  /** Explicit operator acknowledgement after checking current official notification-signature docs. */
  MIDTRANS_SIGNATURE_CONFIG_VERIFIED?: string;
  GOOGLE_PLAY_PACKAGE_NAME?: string;
  GOOGLE_PLAY_SERVICE_ACCOUNT_JSON?: string;
  /** Optional exact HTTPS URL used as the Pub/Sub RTDN push OIDC audience. */
  GOOGLE_PLAY_RTDN_AUDIENCE?: string;
  /** Optional email of the service account configured for authenticated Pub/Sub RTDN push. */
  GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL?: string;
  /** Operator acknowledgement after Developer API access, internal-test purchase, and active catalog entries are verified; RTDN is not required. */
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
