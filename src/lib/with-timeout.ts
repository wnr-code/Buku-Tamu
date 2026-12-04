export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

type TimeoutOperation<T> = PromiseLike<T> | ((signal: AbortSignal) => PromiseLike<T>);

/**
 * Reject a stalled operation after a bounded wait. Passing a factory lets the
 * timeout abort fetch-like work; non-abortable native calls are still observed,
 * but their eventual result cannot resume the timed-out caller.
 */
export function withTimeout<T>(operation: TimeoutOperation<T>, timeoutMs: number, message: string): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) return Promise.reject(new RangeError('timeoutMs must be at least 1ms.'));

  const controller = new AbortController();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError(message));
    }, timeoutMs);

    Promise.resolve()
      .then(() => typeof operation === 'function' ? operation(controller.signal) : operation)
      .then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error: unknown) => { clearTimeout(timer); reject(error); },
      );
  });
}

/** Run one asynchronous action at a time, releasing its UI lock on every exit path. */
export async function runExclusively<T>(
  lock: { running: boolean },
  operation: () => PromiseLike<T>,
  onStart?: () => void,
  onFinally?: () => void,
): Promise<T | undefined> {
  if (lock.running) return undefined;
  lock.running = true;
  try {
    onStart?.();
    return await operation();
  } finally {
    lock.running = false;
    onFinally?.();
  }
}
