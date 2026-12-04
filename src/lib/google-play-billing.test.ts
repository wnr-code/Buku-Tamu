import { describe, expect, it } from 'vitest';
import type { Product, Transaction } from '@capgo/native-purchases';
import { findGooglePlayPlanProduct, isGooglePlayProductMissing, isVerifiableGooglePlayPurchase, type GooglePlayCatalogProduct } from './google-play-billing';

const starter: GooglePlayCatalogProduct = {
  productCode: 'starter', amountIdr: 19000, androidAvailable: true,
  googlePlayProductId: 'starter', googlePlayBasePlanId: 'prepaid-2m',
};

function storeProduct(overrides: Record<string, unknown> = {}): Product {
  return {
    identifier: 'prepaid-2m', planIdentifier: 'starter', title: 'Starter', description: 'Prepaid',
    price: 19000, priceString: 'Rp19.000', currencyCode: 'IDR', currencySymbol: 'Rp',
    isFamilyShareable: false, subscriptionGroupIdentifier: '', subscriptionPeriod: {} as Product['subscriptionPeriod'],
    introductoryPrice: null, discounts: [], offerId: null,
    ...overrides,
  } as Product;
}

describe('Google Play product gate', () => {
  it('accepts only the exact configured base plan and the final IDR price', () => {
    const product = storeProduct();
    expect(findGooglePlayPlanProduct(starter, [product])).toBe(product);
    expect(findGooglePlayPlanProduct({ ...starter, googlePlayBasePlanId: 'prepaid-3m' }, [product])).toBeNull();
    expect(findGooglePlayPlanProduct({ ...starter, googlePlayProductId: 'standard' }, [product])).toBeNull();
    expect(findGooglePlayPlanProduct(starter, [storeProduct({ price: 29000, priceString: 'Rp29.000' })])).toBeNull();
  });

  it('fails closed when Play Console adds offers the native bridge cannot select explicitly', () => {
    expect(findGooglePlayPlanProduct(starter, [storeProduct({ offerId: 'intro-offer' })])).toBeNull();
    expect(findGooglePlayPlanProduct(starter, [storeProduct(), storeProduct({ offerId: 'trial-offer' })])).toBeNull();
  });

  it('allows Play-localized non-IDR prices while requiring a valid store display price', () => {
    expect(findGooglePlayPlanProduct(starter, [storeProduct({ currencyCode: 'USD', currencySymbol: '$', price: 1.99, priceString: '$1.99' })]))
      .toMatchObject({ currencyCode: 'USD', priceString: '$1.99' });
    expect(findGooglePlayPlanProduct(starter, [storeProduct({ priceString: '' })])).toBeNull();
    expect(findGooglePlayPlanProduct({ ...starter, androidAvailable: false }, [storeProduct()])).toBeNull();
  });

  it('treats Play history as a token candidate even when local account metadata is absent', () => {
    const purchase = {
      purchaseState: '1', purchaseToken: 'purchase-token-from-play-history-001',
      appAccountToken: 'ab'.repeat(16), productIdentifier: 'starter',
    } as unknown as Transaction;
    expect(isVerifiableGooglePlayPurchase(purchase)).toBe(true);
    expect(isVerifiableGooglePlayPurchase({ ...purchase, appAccountToken: null })).toBe(true);
    expect(isVerifiableGooglePlayPurchase({ ...purchase, appAccountToken: 'different-local-id' })).toBe(true);
    expect(isVerifiableGooglePlayPurchase({ ...purchase, purchaseState: '2' })).toBe(false);
    expect(isVerifiableGooglePlayPurchase({ ...purchase, purchaseToken: 'short' })).toBe(false);
  });
});

describe('isGooglePlayProductMissing', () => {
  it('recognises the plugin empty-product wording and the Indonesian equivalent', () => {
    expect(isGooglePlayProductMissing('Product not found')).toBe(true);
    expect(isGooglePlayProductMissing('Produk prepaid belum tersedia di Google Play.')).toBe(true);
  });

  it('does not treat unrelated billing failures as a missing product', () => {
    expect(isGooglePlayProductMissing('Google Play Billing tidak didukung pada perangkat ini.')).toBe(false);
    expect(isGooglePlayProductMissing('Network error')).toBe(false);
  });
});
