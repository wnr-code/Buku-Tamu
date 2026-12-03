import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const pluginSource = await readFile(new URL(
  '../node_modules/@capgo/native-purchases/android/src/main/java/ee/forgr/nativepurchases/NativePurchasesPlugin.java',
  import.meta.url,
), 'utf8');
const logStatements = pluginSource.split(/\r?\n/)
  .filter((line) => /\bLog\.(?:v|d|i|w|e)\s*\(/.test(line))
  .join('\n');

describe('native Google Play purchase logging', () => {
  it('never logs purchase tokens, offer tokens, purchase objects, or transaction IDs', () => {
    expect(logStatements).not.toMatch(/purchase\.getPurchaseToken\(\)/);
    expect(logStatements).not.toMatch(/selectedOfferDetails\.getOfferToken\(\)/);
    expect(logStatements).not.toMatch(/purchase\.toString\(\)/);
    expect(logStatements).not.toMatch(/\+\s*purchaseToken\b/);
    expect(logStatements).not.toMatch(/\+\s*purchase\.getOrderId\(\)/);
    expect(logStatements).not.toMatch(/\+\s*purchase\s*[);]/);
  });
});
