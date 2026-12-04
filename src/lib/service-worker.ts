interface RegisterAppServiceWorkerOptions {
  container?: ServiceWorkerContainer;
  scriptUrl?: string;
  onError?: (error: unknown) => void;
  reload?: () => void;
}

/**
 * Register the generated Workbox worker without a second Workbox client wrapper.
 *
 * A manual registration is used because injectRegister is disabled. In that
 * setup the PWA plugin does not apply its autoUpdate defaults automatically,
 * so vite.config.ts explicitly enables skipWaiting and clientsClaim. Recheck on
 * foreground so an app left open across a deployment can pick up the new shell.
 */
export async function registerAppServiceWorker({
  container = 'serviceWorker' in navigator ? navigator.serviceWorker : undefined,
  scriptUrl = '/sw.js',
  onError,
  reload = () => window.location.reload(),
}: RegisterAppServiceWorkerOptions = {}): Promise<ServiceWorkerRegistration | undefined> {
  if (!container) return undefined;
  try {
    const hadController = Boolean(container.controller);
    let reloading = false;
    // Listen before awaiting register(): an update can take control while the
    // registration promise is still resolving.
    container.addEventListener('controllerchange', () => {
      // The first install must not cause a reload loop. An update replaces an
      // existing controller and reloads once so all lazy chunks stay consistent.
      if (!hadController || reloading) return;
      reloading = true;
      reload();
    });

    // Always revalidate the unversioned worker script. Hashed assets remain
    // immutable, while the HTML shell and worker must be checked for updates.
    const registration = await container.register(scriptUrl, { scope: '/', updateViaCache: 'none' });
    if (!registration) throw new Error('Browser tidak mengembalikan registrasi service worker yang valid.');

    // The previous worker listens for Workbox's standard message. This also
    // releases an update that was already waiting before this client loaded.
    if (hadController && registration.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }

    let updateInFlight = false;
    const checkForUpdate = () => {
      if (updateInFlight || (typeof document !== 'undefined' && document.visibilityState !== 'visible')) return;
      updateInFlight = true;
      void registration.update()
        .catch(() => undefined) // Offline/temporary failures are retried on the next foreground.
        .finally(() => { updateInFlight = false; });
    };

    checkForUpdate();
    if (typeof window !== 'undefined') window.addEventListener('focus', checkForUpdate, { passive: true });
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', checkForUpdate);
    return registration;
  } catch (error) {
    // Registration failure must never prevent guest entry or produce an
    // unhandled rejection. Report the actual failure through the bounded outbox.
    try { onError?.(error); } catch { /* Diagnostics are always best-effort. */ }
    return undefined;
  }
}
