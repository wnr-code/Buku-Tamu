import { describe, expect, it } from 'vitest';
import { canStartMidtransCheckout } from './payment-platform';

describe('payment surface policy', () => {
  it('allows configured Midtrans checkout only from the web/PWA', () => {
    expect(canStartMidtransCheckout('web', true, false)).toBe(true);
    expect(canStartMidtransCheckout('web', false, false)).toBe(false);
    expect(canStartMidtransCheckout('web', true, true)).toBe(false);
  });

  it('never exposes Midtrans checkout from a native app, even if the API says Web is available', () => {
    expect(canStartMidtransCheckout('native', true, false)).toBe(false);
  });
});
