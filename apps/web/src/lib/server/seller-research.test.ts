import { it, expect } from 'vitest';
import { researchProducts, productPath, researchOffers } from './seller-research';
import { addOffers, candidates, type Candidate } from '../seller-research';
const script = (name: string, state: unknown) =>
  '<script>window["' + name + '"] = ' + JSON.stringify(state) + ';</script>';
it('uses category cards only and does not trust URLs in saved HTML', () => {
  const html = script('__single-search-result__PROPS', {
    data: {
      products: [
        { contentId: 1, brand: 'Acana', category: { id: 103588 }, url: '//other.invalid/a/c-p-1' },
        { contentId: 2, brand: 'Other', category: { id: 22 } },
      ],
    },
  });
  expect(researchProducts(html, 'cat', true).products).toEqual([
    { brand: 'Acana', ref: '1', path: '/marka/urun-p-1' },
  ]);
  expect(productPath('//other.invalid/a/c-p-1', '1')).toBeNull();
});
it.each([
  ['cat', '103588', 1030],
  ['dog', '103620', 1031],
] as const)('accepts modern %s cards only within the selected category', (category, root, leaf) => {
  const html = script('__single-search-result__PROPS', {
    data: {
      search: { resolvedQuery: { filters: [{ filterKey: 'WebCategory', values: [root] }] } },
      products: [
        {
          contentId: 749836,
          title: { brand: 'Pro Plan' },
          category: { id: leaf },
          url: '/pro-plan/mama-p-749836?merchantId=3',
        },
      ],
    },
  });
  expect(researchProducts(html, category).products).toEqual([
    { ref: '749836', brand: 'Pro Plan', path: '/pro-plan/mama-p-749836' },
  ]);
  expect(() => researchProducts(html, category === 'cat' ? 'dog' : 'cat', true)).toThrow();
});

it('removes known IDs and matching companies and never binds another merchant identity', () => {
  const html = script('__envoy__SHARED_PROPS', {
    product: {
      id: 42,
      merchantListing: {
        merchant: { id: 12, name: 'Pet', taxNumber: '1234567890', officialName: 'Firma' },
        winnerVariant: {},
        otherMerchants: [{ id: 23, name: 'Second' }],
      },
    },
  });
  const known = {
    key: 'k',
    marketplaceCode: 'hepsiburada',
    sellerRef: 'abc',
    groupId: null,
    name: 'Other',
    storedTax: '1234567890',
    resolvedTax: null,
    officialName: null,
  };
  expect(researchOffers(html, '42', [known]).offers[0]).toMatchObject({ ref: '12', excluded: true });
  expect(
    researchOffers(html, '42', [{ ...known, marketplaceCode: 'trendyol', sellerRef: '12', storedTax: null }])
      .offers[0]?.excluded,
  ).toBe(true);
  expect(researchOffers(html, '42', [], '77').offers).toEqual([]);
  expect(() => researchOffers(html, '99', [], undefined, true)).toThrow();
});
it('requires two distinct brands and drops verified existing stores across all pages', () => {
  const m = new Map<string, Candidate>(),
    excluded = new Set<string>();
  const offer = { ref: '1', name: 'Sample', official: null, excluded: false };
  const p = { ref: '1', brand: 'Acana', path: '' };
  addOffers(m, excluded, p, [offer]);
  addOffers(m, excluded, { ...p, ref: '2', brand: 'ACANA' }, [offer]);
  expect(candidates(m)).toHaveLength(0);
  addOffers(m, excluded, { ...p, ref: '3', brand: 'Orijen' }, [offer]);
  expect(candidates(m)).toHaveLength(1);
  addOffers(m, excluded, p, [{ ...offer, excluded: true }]);
  expect(candidates(m)).toHaveLength(0);
});
