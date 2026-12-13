import { describe, expect, it } from 'vitest';
import { companyDirectory, type StoreAccount } from './company-directory';
import { projectedStock } from './hepsiburada-stock';

const store = (
  marketplaceCode: string,
  sellerRef: string,
  fields: Partial<StoreAccount> = {},
): StoreAccount => ({
  key: marketplaceCode + '::' + sellerRef,
  marketplaceCode,
  sellerRef,
  name: 'PETNOSSA',
  groupId: null,
  officialName: 'Örnek Mağaza Ltd.',
  storedTax: null,
  resolvedTax: null,
  ...fields,
});
const ty = store('trendyol', 't1', { resolvedTax: '1234567890' });
const hb = store('hepsiburada', 'h1', { storedTax: '1234567890', officialName: 'Örnek Ltd.' });
const snapshot = { ref: 'h1', qty: 5, pack: 1, scannedAt: 1_000_000 };
const { company } = companyDirectory([ty, hb]);

describe('marketplace company matching', () => {
  it('matches different titles by tax number and never by storefront name alone', () => {
    expect(companyDirectory([ty, hb]).automaticPeers('trendyol', 't1')).toEqual([ty, hb]);
    expect(companyDirectory([ty, { ...hb, storedTax: null }]).automaticPeers('trendyol', 't1')).toEqual([]);
  });
  it('matches a normalised title when the tax number is missing and unambiguous', () => {
    const noVkn = store('hepsiburada', 'h1', { officialName: ' ÖRNEK  MAĞAZA LTD. ' });
    expect(companyDirectory([ty, noVkn]).automaticPeers('hepsiburada', 'h1')).toHaveLength(2);
    expect(
      companyDirectory([{ ...ty, resolvedTax: null }, noVkn]).automaticPeers('trendyol', 't1'),
    ).toHaveLength(2);
    const conflict = store('trendyol', 't2', { storedTax: '9876543210' });
    expect(companyDirectory([ty, noVkn, conflict]).automaticPeers('trendyol', 't1')).toEqual([]);
    expect(
      companyDirectory([ty, { ...hb, resolvedTax: '9876543210' }]).automaticPeers('trendyol', 't1'),
    ).toEqual([]);
  });
  it('respects a manual group and keeps single-market accounts separate', () => {
    const grouped = companyDirectory([ty, { ...hb, groupId: 'manual' }]);
    expect(grouped.automaticPeers('trendyol', 't1')).toEqual([]);
    expect(grouped.automaticPeers('hepsiburada', 'h1')).toEqual([]);
    expect(grouped.company('hepsiburada', 'h1')).toBe('group:manual');
    expect(companyDirectory([ty, store('trendyol', 't2')]).automaticPeers('trendyol', 't1')).toEqual([]);
  });
});

describe('stock attributed to a matching marketplace account', () => {
  it('preserves zero and never sums identical duplicate offers', () => {
    expect(projectedStock(company, ['t1'], 1, 1_000_000, [snapshot, snapshot]).get('t1')).toBe(5);
    expect(projectedStock(company, ['t1'], 1, 1_000_000, [{ ...snapshot, qty: 0 }]).get('t1')).toBe(0);
  });
  it('omits missing, negative or conflicting quantities, stale checks and other packs', () => {
    for (const o of [
      { qty: null },
      { qty: -1 },
      { pack: 2 },
      { scannedAt: null },
      { scannedAt: 2_800_001 },
    ]) {
      expect(projectedStock(company, ['t1'], 1, 1_000_000, [{ ...snapshot, ...o }]).size).toBe(0);
    }
    expect(projectedStock(company, ['t1'], 1, 1_000_000, [snapshot, { ...snapshot, qty: 6 }]).size).toBe(0);
    expect(
      projectedStock(company, ['t1'], 1, 1_000_000, [snapshot, { ...snapshot, scannedAt: null }]).size,
    ).toBe(0);
  });
  it('does not assign a stock value if several storefronts could own it', () => {
    const directory = companyDirectory([ty, hb, store('trendyol', 't2'), store('hepsiburada', 'h2')]);
    expect(projectedStock(directory.company, ['t1', 't2'], 1, 1_000_000, [snapshot]).size).toBe(0);
    expect(
      projectedStock(directory.company, ['t1'], 1, 1_000_000, [snapshot, { ...snapshot, ref: 'h2' }]).size,
    ).toBe(0);
  });
  it('keeps the existing unit conversion for manual links', () => {
    expect(projectedStock(() => 'group:g', ['t1'], 2, null, [snapshot]).get('t1')).toBe(2);
  });
});
