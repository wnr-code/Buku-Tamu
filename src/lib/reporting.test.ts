import { describe, expect, it } from 'vitest';
import { sanitizeDiagnostic } from './reporting';

describe('privacy-safe diagnostics', () => {
  it('removes credential-shaped values, JWTs, query strings, and control characters', () => {
    const input = 'Failure token=abc123 password:secret-value https://example.test/path?email=guest@example.test\u0000 eyJabcdefghijk.abcdefghijk.abcdefghijk';
    const clean = sanitizeDiagnostic(input);
    expect(clean).not.toContain('abc123');
    expect(clean).not.toContain('secret-value');
    expect(clean).not.toContain('guest@example.test');
    expect(clean).not.toContain('eyJabcdefghijk');
    expect(clean).toContain('[redacted]');
  });

  it('bounds diagnostic size so guest-sized payloads cannot enter an issue', () => {
    expect(sanitizeDiagnostic('x'.repeat(20_000), 600)).toHaveLength(600);
  });
});
