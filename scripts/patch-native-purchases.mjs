import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pluginRoot = resolve(root, 'node_modules/@capgo/native-purchases');
const expectedVersion = '7.19.3';
const pluginPackage = JSON.parse(await readFile(resolve(pluginRoot, 'package.json'), 'utf8'));
if (pluginPackage.version !== expectedVersion) {
  throw new Error(`Review native-purchases logging patch before changing ${expectedVersion}; installed ${pluginPackage.version}.`);
}

const sourcePath = resolve(pluginRoot, 'android/src/main/java/ee/forgr/nativepurchases/NativePurchasesPlugin.java');
let source = await readFile(sourcePath, 'utf8');
const replacements = [
  ['Log.d(TAG, "Purchase details: " + purchase.toString());', 'Log.d(TAG, "Purchase details received; sensitive fields redacted.");'],
  ['Log.i(NativePurchasesPlugin.TAG, "handlePurchase" + purchase);', 'Log.i(NativePurchasesPlugin.TAG, "handlePurchase event received.");'],
  ['Log.d(TAG, "Purchase token: " + purchase.getPurchaseToken());', 'Log.d(TAG, "Purchase token received [REDACTED].");'],
  ['Log.d(TAG, "Resolving purchase call with transactionId: " + purchase.getPurchaseToken());', 'Log.d(TAG, "Resolving purchase call.");'],
  ['Log.d(TAG, "acknowledgePurchase() called with token: " + purchaseToken);', 'Log.d(TAG, "acknowledgePurchase() called [REDACTED].");'],
  ['Log.d(TAG, "Set offer token: " + selectedOfferDetails.getOfferToken());', 'Log.d(TAG, "Set offer token [REDACTED].");'],
  ['Log.d(TAG, "Purchase token: " + purchaseToken);', 'Log.d(TAG, "Purchase token [REDACTED].");'],
  ['Log.i(NativePurchasesPlugin.TAG, "onConsumeResponse OK " + billingResult + purchaseToken);', 'Log.i(NativePurchasesPlugin.TAG, "onConsumeResponse OK " + billingResult);'],
  ['Log.i(NativePurchasesPlugin.TAG, "onConsumeResponse OTHER " + billingResult + purchaseToken);', 'Log.i(NativePurchasesPlugin.TAG, "onConsumeResponse OTHER " + billingResult);'],
  ['Log.d(TAG, "Offer token: " + selectedOfferDetails.getOfferToken());', 'Log.d(TAG, "Offer token [REDACTED].");'],
  ['Log.d(TAG, "Processing purchase: " + purchase.getOrderId());', 'Log.d(TAG, "Processing purchase.");'],
  ['Log.d(TAG, "Processing in-app purchase: " + purchase.getOrderId());', 'Log.d(TAG, "Processing in-app purchase.");'],
  ['Log.d(TAG, "Processing subscription purchase: " + purchase.getOrderId());', 'Log.d(TAG, "Processing subscription purchase.");'],
  ['Log.d(TAG, "Manually acknowledging purchase with token: " + purchaseToken);', 'Log.d(TAG, "Manually acknowledging purchase [REDACTED].");'],
  ['Log.d(TAG, "Consuming purchase with token: " + purchaseToken);', 'Log.d(TAG, "Consuming purchase [REDACTED].");'],
];

let changed = 0;
for (const [upstream, redacted] of replacements) {
  const occurrences = source.split(upstream).length - 1;
  if (occurrences === 1) {
    source = source.replace(upstream, redacted);
    changed += 1;
  } else if (occurrences > 1 || !source.includes(redacted)) {
    throw new Error(`Expected native-purchases logging site changed or duplicated: ${upstream}`);
  }
}
const logLines = source.split(/\r?\n/).filter((line) => /\bLog\.(?:v|d|i|w|e)\s*\(/.test(line));
const sensitiveLogValue = /purchase\.getPurchaseToken\(\)|selectedOfferDetails\.getOfferToken\(\)|purchase\.toString\(\)|\+\s*purchaseToken\b|\+\s*purchase\.getOrderId\(\)|\+\s*purchase\s*[);]/;
if (logLines.some((line) => sensitiveLogValue.test(line))) {
  throw new Error('Native-purchases still logs a purchase token, offer token, purchase object, or transaction ID.');
}
if (changed > 0) await writeFile(sourcePath, source);
console.log(`Verified native-purchases ${expectedVersion}: redacted ${replacements.length} sensitive Android log sites.`);
