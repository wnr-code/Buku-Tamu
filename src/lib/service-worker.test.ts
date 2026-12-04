import { describe, expect, it, vi } from 'vitest';
import { registerAppServiceWorker } from './service-worker';

function containerMock(controller: ServiceWorker | null = null) {
  const listeners = new Map<string, () => void>();
  const registration = { waiting: undefined } as unknown as ServiceWorkerRegistration;
  return {
    registration,
    container: {
      controller,
      register: vi.fn(async () => registration),
      addEventListener: vi.fn((type: string, listener: () => void) => listeners.set(type, listener)),
    } as unknown as ServiceWorkerContainer,
    emit(type: string) { listeners.get(type)?.(); },
  };
}

describe('service worker registration', () => {
  it('does nothing when the browser has no service worker support', async () => {
    expect(await registerAppServiceWorker({ container: undefined })).toBeUndefined();
  });

  it('registers the generated worker without reading registration.waiting', async () => {
    const { container, registration } = containerMock();
    const waiting = vi.fn(() => { throw new Error('waiting must not be read'); });
    Object.defineProperty(registration, 'waiting', { configurable: true, get: waiting });

    await expect(registerAppServiceWorker({ container })).resolves.toBe(registration);
    expect(container.register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' });
    expect(waiting).not.toHaveBeenCalled();
  });

  it('reloads once for an update, but not for the first controller', async () => {
    const first = containerMock();
    const firstReload = vi.fn();
    await registerAppServiceWorker({ container: first.container, reload: firstReload });
    first.emit('controllerchange');
    expect(firstReload).not.toHaveBeenCalled();

    const update = containerMock({ scriptURL: 'https://example.test/sw.js' } as ServiceWorker);
    const updateReload = vi.fn();
    await registerAppServiceWorker({ container: update.container, reload: updateReload });
    update.emit('controllerchange');
    update.emit('controllerchange');
    expect(updateReload).toHaveBeenCalledTimes(1);
  });

  it('observes an update that takes control before register resolves', async () => {
    const update = containerMock({ scriptURL: 'https://example.test/sw.js' } as ServiceWorker);
    let resolveRegistration!: (registration: ServiceWorkerRegistration) => void;
    update.container.register = vi.fn(() => new Promise<ServiceWorkerRegistration>((resolve) => { resolveRegistration = resolve; }));
    const reload = vi.fn();

    const pending = registerAppServiceWorker({ container: update.container, reload });
    update.emit('controllerchange');
    resolveRegistration(update.registration);
    await expect(pending).resolves.toBe(update.registration);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('contains rejected registrations and reports the real failure once', async () => {
    const failure = new Error('Rejected');
    const container = {
      controller: null,
      register: vi.fn(async () => { throw failure; }),
      addEventListener: vi.fn(),
    } as unknown as ServiceWorkerContainer;
    const onError = vi.fn();

    await expect(registerAppServiceWorker({ container, onError })).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(failure);
  });

  it('rejects an empty registration without reading waiting', async () => {
    const container = {
      controller: null,
      register: vi.fn(async () => undefined),
      addEventListener: vi.fn(),
    } as unknown as ServiceWorkerContainer;
    const onError = vi.fn();

    await expect(registerAppServiceWorker({ container, onError })).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('registrasi service worker') }));
  });
});
