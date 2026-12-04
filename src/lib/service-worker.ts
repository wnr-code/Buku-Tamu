interface RegisterAppServiceWorkerOptions {
  container?: ServiceWorkerContainer;
  scriptUrl?: string;
  onError?: (error: unknown) => void;
  reload?: () => void;
}

/**
 * Register the generated Workbox worker without a second Workbox client wrapper.
 *
 * The wrapper previously produced `reading 'waiting'` when a browser returned an
 * invalid/empty registration. The native API is sufficient here because the
 * generated worker already calls skipWaiting and clientsClaim.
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
    // Listen before awaiting register(): an already-waiting update can take
    // control before the registration promise settles.
    container.addEventListener('controllerchange', () => {
      // The first install must not cause a reload loop. An update replaces an
      // existing controller and reloads once so all lazy chunks stay consistent.
      if (!hadController || reloading) return;
      reloading = true;
      reload();
    });
    // Always revalidate the unversioned worker script; browsers/CDNs must not keep
    // controlling an outdated admin bundle after a production deployment.
    const registration = await container.register(scriptUrl, { scope: '/', updateViaCache: 'none' });
    if (!registration) throw new Error('Browser tidak mengembalikan registrasi service worker yang valid.');
    return registration;
  } catch (error) {
    // Registration failure must never prevent guest entry or produce an
    // unhandled rejection. Report the actual failure through the bounded outbox.
    try { onError?.(error); } catch { /* Diagnostics are always best-effort. */ }
    return undefined;
  }
}
