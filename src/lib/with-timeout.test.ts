import { afterEach, describe, expect, it, vi } from 'vitest';
import { runExclusively, TimeoutError, withTimeout } from './with-timeout';

afterEach(() => { vi.useRealTimers(); });

describe('withTimeout', () => {
  it('returns an operation result and clears the timer when it completes in time', async () => {
    vi.useFakeTimers();
    await expect(withTimeout(() => Promise.resolve('done'), 1_000, 'too slow')).resolves.toBe('done');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aborts cancellable work and rejects a stuck operation with a timeout error', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const result = withTimeout((receivedSignal) => {
      signal = receivedSignal;
      return new Promise<string>(() => undefined);
    }, 1_000, 'Google Play timed out.');
    const assertion = expect(result).rejects.toMatchObject({ name: 'TimeoutError', message: 'Google Play timed out.' });
    await vi.advanceTimersByTimeAsync(1_000);
    await assertion;
    expect(signal?.aborted).toBe(true);
  });

  it('preserves errors from the operation', async () => {
    const failure = new Error('provider failure');
    await expect(withTimeout(() => Promise.reject(failure), 1_000, 'too slow')).rejects.toBe(failure);
  });

  it('validates the timeout duration and exposes a recognizable timeout error', async () => {
    await expect(withTimeout(Promise.resolve('unused'), 0, 'too slow')).rejects.toBeInstanceOf(RangeError);
    expect(new TimeoutError('timed out').name).toBe('TimeoutError');
  });

  it('releases the restore lock and loading state after a timeout so another attempt can start', async () => {
    vi.useFakeTimers();
    const lock = { running: false };
    let loading = false;
    const attempt = runExclusively(
      lock,
      () => withTimeout(() => new Promise<string>(() => undefined), 1_000, 'restore timed out'),
      () => { loading = true; },
      () => { loading = false; },
    );
    const assertion = expect(attempt).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(lock.running).toBe(true);
    expect(loading).toBe(true);

    await vi.advanceTimersByTimeAsync(1_000);
    await assertion;
    expect(lock.running).toBe(false);
    expect(loading).toBe(false);
    await expect(runExclusively(lock, () => Promise.resolve('retry'))).resolves.toBe('retry');
    expect(lock.running).toBe(false);
  });
});
