import { expect, it } from 'vitest';
import { DEFAULT_AUDIT_THRESHOLDS } from '@buybox/core';
import { periodFindings, type AuditCard, type OfferFacts } from './overview-findings';

const card: AuditCard = {
  id: 'one',
  market: 'trendyol',
  name: 'Mama',
  brand: 'Felicia',
  brandId: 'felicia',
  groupId: 'food',
  categoryRef: null,
  categoryName: null,
  viaBrandRef: true,
  viaSearchTerm: false,
  brandRefSearched: true,
  psf: '20000',
  multiplier: 2,
  tolerance: null,
};
const offer: OfferFacts = {
  product: 'one',
  ref: 'pet',
  name: 'PETNOSSA',
  first: 1,
  last: 10,
  count: 1,
  cheapest: 1,
  deviation: -4,
  lowest: '18000',
  lowestAt: 4,
  below: 1,
  lastBelow: 4,
};
function report(cards: AuditCard[], offers: OfferFacts[]) {
  return periodFindings(
    new Map(cards.map((c) => [c.id, c])),
    offers,
    DEFAULT_AUDIT_THRESHOLDS,
    10,
    [],
    () => 'undefined',
    (market, ref) => ({ market, ref, name: ref }),
  );
}

it('uses the same pack PSF and per-product tolerance for the review list and ranking', () => {
  const exact = report([{ ...card, tolerance: '10' }], [offer]);
  expect(exact.findings).toHaveLength(0);
  expect(exact.cuts).toHaveLength(0);
  const outside = report([{ ...card, tolerance: '0' }], [{ ...offer, lowest: '19900' }]);
  expect(outside.findings).toMatchObject([
    { kind: 'belowReferencePrice', seller: 'PETNOSSA', product: 'one' },
  ]);
  expect(outside.cuts).toMatchObject([{ product: 'one', threshold: 0, pct: 0.5, at: 4 }]);
});

it('requires enough distinct cards in the same marketplace and brand for persistent undercutting', () => {
  const cards = ['one', 'two', 'three'].map((id) => ({ ...card, id, psf: null, multiplier: null }));
  const offers = cards.map((c) => ({ ...offer, product: c.id, below: 0, lastBelow: null }));
  expect(report(cards, offers).findings).toMatchObject([{ kind: 'persistentUndercut', ref: 'pet' }]);
  expect(report(cards.slice(0, 2), offers.slice(0, 2)).findings).toHaveLength(0);
  expect(report([{ ...cards[0]!, market: 'hepsiburada' }, ...cards.slice(1)], offers).findings).toHaveLength(
    0,
  );
  expect(
    report([{ ...cards[0]!, brand: 'Acana', brandId: 'acana' }, ...cards.slice(1)], offers).findings,
  ).toHaveLength(0);
});
