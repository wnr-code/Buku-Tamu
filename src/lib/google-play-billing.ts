import { Capacitor } from '@capacitor/core';
import { NativePurchases, PURCHASE_TYPE, type Product, type Transaction } from '@capgo/native-purchases';

export interface GooglePlayCatalogProduct {
  productCode: string;
  amountIdr: number;
  androidAvailable: boolean;
  googlePlayProductId: string | null;
  googlePlayBasePlanId: string | null;
}

export interface GooglePlayAvailableProduct {
  storeProduct: Product;
}

export function isAndroidBillingPlatform(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/** Select only the exact prepaid base plan. This plugin version cannot select promotional offer tokens. */
export function findGooglePlayPlanProduct(
  catalogProduct: GooglePlayCatalogProduct,
  products: Product[],
): Product | null {
  if (!catalogProduct.androidAvailable || !catalogProduct.googlePlayProductId || !catalogProduct.googlePlayBasePlanId) return null;
  const matching = products.filter((product) => product.planIdentifier === catalogProduct.googlePlayProductId
    && product.identifier === catalogProduct.googlePlayBasePlanId);
  if (matching.length !== 1) return null;
  const product = matching[0];
  if (product.offerId || !product.priceString?.trim() || !/^[A-Z]{3}$/.test(product.currencyCode)
    || !Number.isFinite(product.price) || product.price <= 0) return null;
  // The configured Indonesia price is final; a mispriced IDR base plan stays unavailable.
  if (product.currencyCode === 'IDR' && Math.abs(product.price - catalogProduct.amountIdr) > 0.01) return null;
  return product;
}

export async function loadGooglePlayPlanProducts(
  catalogProducts: GooglePlayCatalogProduct[],
): Promise<Record<string, GooglePlayAvailableProduct | null>> {
  if (!isAndroidBillingPlatform()) throw new Error('Google Play Billing hanya tersedia di Android.');
  const eligible = catalogProducts.filter((product) => product.androidAvailable
    && product.googlePlayProductId && product.googlePlayBasePlanId);
  const result: Record<string, GooglePlayAvailableProduct | null> = Object.fromEntries(
    eligible.map((product) => [product.productCode, null]),
  );
  if (!eligible.length) return result;
  const { isBillingSupported } = await NativePurchases.isBillingSupported();
  if (!isBillingSupported) throw new Error('Google Play Billing tidak didukung pada perangkat ini.');
  const identifiers = [...new Set(eligible.map((product) => product.googlePlayProductId!))];
  const { products } = await NativePurchases.getProducts({
    productIdentifiers: identifiers,
    productType: PURCHASE_TYPE.SUBS,
  });
  for (const catalogProduct of eligible) {
    const storeProduct = findGooglePlayPlanProduct(catalogProduct, products);
    if (storeProduct) result[catalogProduct.productCode] = { storeProduct };
  }
  return result;
}

export async function getFreshGooglePlayPlan(
  catalogProduct: GooglePlayCatalogProduct,
): Promise<Product> {
  const available = await loadGooglePlayPlanProducts([catalogProduct]);
  const storeProduct = available[catalogProduct.productCode]?.storeProduct;
  if (!storeProduct) throw new Error('Produk atau base plan prepaid belum tersedia di Google Play, atau harganya tidak cocok dengan katalog.');
  return storeProduct;
}

export async function purchaseGooglePlayPlan(
  catalogProduct: GooglePlayCatalogProduct,
  appAccountId: string,
): Promise<Transaction> {
  if (!/^[0-9a-f]{32}$/.test(appAccountId)) throw new Error('ID akun pembelian tidak valid.');
  await getFreshGooglePlayPlan(catalogProduct);
  if (!catalogProduct.googlePlayProductId || !catalogProduct.googlePlayBasePlanId) throw new Error('Pemetaan produk Google Play tidak tersedia.');
  const transaction = await NativePurchases.purchaseProduct({
    productIdentifier: catalogProduct.googlePlayProductId,
    planIdentifier: catalogProduct.googlePlayBasePlanId,
    productType: PURCHASE_TYPE.SUBS,
    appAccountToken: appAccountId,
    autoAcknowledgePurchases: false,
  });
  if (transaction.purchaseState !== '1' || transaction.productIdentifier !== catalogProduct.googlePlayProductId
    || typeof transaction.purchaseToken !== 'string' || transaction.purchaseToken.length < 20) {
    throw new Error('Pembelian belum berstatus selesai. Periksa status pembelian Google Play sebelum mencoba lagi.');
  }
  return transaction;
}

export function isVerifiableGooglePlayPurchase(purchase: Transaction): boolean {
  return purchase.purchaseState === '1'
    && typeof purchase.purchaseToken === 'string' && purchase.purchaseToken.length >= 20
    && typeof purchase.appAccountToken === 'string' && /^[0-9a-f]{32}$/.test(purchase.appAccountToken);
}

/** Return locally discovered Play purchases only as candidates for a server verification request. */
export async function getGooglePlayPurchases(): Promise<Transaction[]> {
  if (!isAndroidBillingPlatform()) throw new Error('Google Play Billing hanya tersedia di Android.');
  const { isBillingSupported } = await NativePurchases.isBillingSupported();
  if (!isBillingSupported) throw new Error('Google Play Billing tidak didukung pada perangkat ini.');
  const { purchases } = await NativePurchases.getPurchases({ productType: PURCHASE_TYPE.SUBS });
  return purchases.filter(isVerifiableGooglePlayPurchase);
}

/** Fetch a token from Play's native purchase history only when the signed-in app order has its account ID. */
export async function getGooglePlayPurchaseForOrder(appAccountId: string): Promise<Transaction | null> {
  if (!/^[0-9a-f]{32}$/.test(appAccountId)) return null;
  const { purchases } = await NativePurchases.getPurchases({
    productType: PURCHASE_TYPE.SUBS,
    appAccountToken: appAccountId,
  });
  return purchases.find((purchase) => purchase.appAccountToken === appAccountId
    && isVerifiableGooglePlayPurchase(purchase)) || null;
}
