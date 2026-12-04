import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface WorkerConfig {
  name: string;
  main: string;
  build: { command: string };
  keep_vars: boolean;
  vars: Record<string, string>;
  assets: {
    directory: string;
    not_found_handling: string;
    run_worker_first: string[];
  };
  kv_namespaces: Array<{ binding: string; id: string }>;
  r2_buckets: Array<{ binding: string; bucket_name: string }>;
  triggers: { crons: string[] };
  previews: Record<string, unknown>;
}

const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8')) as WorkerConfig;

describe('combined Web and API Worker deployment', () => {
  it('routes API requests to the Worker and uses native SPA fallback', () => {
    expect(config).toMatchObject({
      name: 'buku-tamu',
      main: 'cloudflare/worker.ts',
      keep_vars: true,
      assets: {
        directory: './dist',
        not_found_handling: 'single-page-application',
        run_worker_first: ['/api/*'],
      },
    });
  });

  it('builds Web assets before Wrangler deploy and preview commands', () => {
    expect(config.build.command).toBe('npm run build');
  });

  it('binds the public Google Play package name at Worker runtime', () => {
    expect(config.vars.GOOGLE_PLAY_PACKAGE_NAME).toBe('id.bukutamu.app');
  });

  it('retains the required KV, R2, and scheduled purge bindings', () => {
    expect(config.kv_namespaces.map(({ binding }) => binding)).toEqual(['RATE_LIMIT', 'APP_CONFIG']);
    expect(config.r2_buckets).toEqual([{ binding: 'BukuTamu', bucket_name: 'cloud' }]);
    expect(config.triggers.crons).toEqual(['*/15 * * * *']);
  });

  it('keeps Cloudflare Worker Previews isolated from production bindings', () => {
    expect(config.previews).toEqual({});
  });

  it('does not reintroduce the Pages redirect rejected by Workers Assets', () => {
    expect(existsSync(new URL('../public/_redirects', import.meta.url))).toBe(false);
  });
});
