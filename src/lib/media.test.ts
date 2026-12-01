import { describe, expect, it } from 'vitest';
import { shouldUseLocalMedia } from './media';

describe('local media versus remote R2 revisions', () => {
  it('uses a local Blob offline or before it has a remote path', () => {
    expect(shouldUseLocalMedia('bukutamu/tenants/a/events/e/cover/old.jpg', undefined, false)).toBe(true);
    expect(shouldUseLocalMedia('blob:local-preview', undefined, true)).toBe(true);
  });

  it('uses a matching local Blob but not one belonging to an older remote object', () => {
    const current = 'bukutamu/tenants/a/events/e/cover/current.jpg';
    expect(shouldUseLocalMedia(current, current, true)).toBe(true);
    expect(shouldUseLocalMedia(current, 'bukutamu/tenants/a/events/e/cover/old.jpg', true)).toBe(false);
    expect(shouldUseLocalMedia(current, undefined, true)).toBe(false);
  });
});
