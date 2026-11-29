/**
 * Table-driven, like every decision branch in this package. Amounts are kuruş.
 */
import { describe, expect, it } from 'vitest';
import type { BrandProductPrices } from './band.js';
import { buildUnitSellerView, type UnitSellerCard, type UnitSellerOffer } from './unit-sellers.js';

// PSF 100,00 a unit, min 80,00: a ×3 card's band is 240,00 … 300,00.
const BAND: BrandProductPrices = { referencePrice: 100_00n, minPrice: 80_00n, maxPrice: null };

function offer(overrides: Partial<UnitSellerOffer> = {}): UnitSellerOffer {
  return {
    status: 'ok',
    rank: 2,
    sellerRef: '1',
    sellerName: 'Ali',
    price: 100_00n,
    finalPrice: null,
    offeredStock: 10,
    ...overrides,
  };
}

function card(id: string, unitMultiplier: number, offers: UnitSellerOffer[], marketplaceCode = 'trendyol'): UnitSellerCard {
  return { trackedProductId: id, marketplaceCode, unitMultiplier, offers };
}

describe('buildUnitSellerView (doc 17 §2.2)', () => {
  it.each([
    { name: 'inside the band', price: 90_00n, finalPrice: null, status: 'inBand', source: 'price' },
    { name: 'below the min', price: 79_99n, finalPrice: null, status: 'belowMin', source: 'price' },
    { name: 'above the PSF when there is no max', price: 100_01n, finalPrice: null, status: 'aboveMax', source: 'price' },
    { name: 'exactly the min is inside', price: 80_00n, finalPrice: null, status: 'inBand', source: 'price' },
    { name: 'the coupon price is judged when there is one', price: 90_00n, finalPrice: 70_00n, status: 'belowMin', source: 'finalPrice' },
  ] as const)('judges each offer like the alarm does: $name', ({ price, finalPrice, status, source }) => {
    const [row] = buildUnitSellerView(BAND, [card('a', 1, [offer({ price, finalPrice })])]).rows;
    expect(row).toMatchObject({ status, priceSource: source });
  });

  it('scales the band and the stock by the multiplier', () => {
    const [row] = buildUnitSellerView(BAND, [card('a', 3, [offer({ price: 239_99n, offeredStock: 10 })])]).rows;
    expect(row).toMatchObject({ status: 'belowMin', units: 30, unitPriceForDisplay: 80_00n, cardPrice: 239_99n });
  });

  it('orders by exact unit price, not by the rounded display figure', () => {
    // 600,01 on a ×6 card and 100,00 on a ×1 card both display 100,00 a unit; the ×1 is cheaper.
    const { rows } = buildUnitSellerView(BAND, [
      card('six', 6, [offer({ sellerRef: 'x', sellerName: 'Altı', price: 600_01n })]),
      card('one', 1, [offer({ sellerRef: 'y', sellerName: 'Bir', price: 100_00n })]),
    ]);
    expect(rows.map((r) => r.trackedProductId)).toEqual(['one', 'six']);
    expect(rows.map((r) => r.unitPriceForDisplay)).toEqual([100_00n, 100_00n]);
  });

  it('puts the buybox first among equal unit prices', () => {
    const { rows } = buildUnitSellerView(BAND, [
      card('a', 1, [offer({ sellerRef: '1', sellerName: 'Ali', rank: 2 }), offer({ sellerRef: '2', sellerName: 'Zeki', rank: 1 })]),
    ]);
    expect(rows.map((r) => r.sellerName)).toEqual(['Zeki', 'Ali']);
    expect(rows[0]!.isBuybox).toBe(true);
  });

  it('drops an offer with no usable price', () => {
    const { rows } = buildUnitSellerView(BAND, [card('a', 1, [offer({ price: null }), offer({ price: 0n }), offer()])]);
    expect(rows).toHaveLength(1);
  });

  it('adds a seller up across cards, in units, and says when a stock is missing', () => {
    const { sellers } = buildUnitSellerView(BAND, [
      card('one', 1, [offer({ offeredStock: 5, rank: 1 })]),
      card('three', 3, [offer({ price: 230_00n, offeredStock: 10 })]),
      card('six', 6, [offer({ price: 600_00n, offeredStock: null })]),
    ]);
    expect(sellers).toEqual([
      {
        sellerKey: 'trendyol:id:1',
        marketplaceCode: 'trendyol',
        sellerRef: '1',
        sellerName: 'Ali',
        offerCount: 3,
        units: 35,
        unitsKnown: true,
        unitsPartial: true,
        holdsBuybox: true,
        belowMin: true,
        aboveMax: false,
      },
    ]);
  });

  it('a seller with no stock on any offer has unknown stock, not zero', async () => {
    const { sellers } = buildUnitSellerView(BAND, [card('a', 1, [offer({ offeredStock: null })])]);
    expect(sellers[0]).toMatchObject({ units: 0, unitsKnown: false, unitsPartial: true });
  });

  it.each([
    { name: 'the same id on two marketplaces is two sellers', a: offer(), b: offer(), bMarket: 'hepsiburada', count: 2 },
    { name: 'no id on either side falls back to the name', a: offer({ sellerRef: null }), b: offer({ sellerRef: null }), bMarket: 'trendyol', count: 1 },
    { name: 'different ids are different sellers even with one name', a: offer(), b: offer({ sellerRef: '2' }), bMarket: 'trendyol', count: 2 },
  ] as const)('seller identity: $name', ({ a, b, bMarket, count }) => {
    const { sellers } = buildUnitSellerView(BAND, [card('a', 1, [a]), card('b', 1, [b], bMarket)]);
    expect(sellers).toHaveLength(count);
  });

  it.each([
    { name: 'offers', offers: [offer()], state: 'offers' },
    { name: 'a look that found nobody', offers: [offer({ status: 'noOffers', rank: null, price: null })], state: 'noOffers' },
    { name: 'a failed look', offers: [offer({ status: 'fetchFailed', rank: null, price: null })], state: 'unread' },
    { name: 'never looked at', offers: [], state: 'unread' },
  ] as const)('says what each card’s last look was: $name', ({ offers, state }) => {
    expect(buildUnitSellerView(BAND, [card('a', 1, offers)]).cards.get('a')).toBe(state);
  });
});
