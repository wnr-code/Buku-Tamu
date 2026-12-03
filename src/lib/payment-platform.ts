export type PaymentSurface = 'web' | 'native';

/** Midtrans checkout is for browser/PWA only; native storefronts must use their platform billing. */
export function canStartMidtransCheckout(surface: PaymentSurface, webAvailable: boolean, isDemo: boolean): boolean {
  return surface === 'web' && webAvailable && !isDemo;
}
