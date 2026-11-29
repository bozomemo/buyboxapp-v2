/**
 * Every seller of a brand product, across all its linked cards, per unit (doc 17 §2.2, build plan
 * 11.4) — "kimler bu ürünü kaç stokla satıyor".
 *
 * Pure. The caller hands in each card's latest look; nothing here reads a clock or a database.
 *
 * - **Each offer is judged by `evaluateBand`**, the one judge of a band: the same `finalPrice`
 *   fallback, the same boundary rule, thresholds multiplied rather than the price divided. Only
 *   the buybox holder can open a violation (§5.1); the other rows' verdicts are information.
 * - **Ordered by unit price exactly.** Two offers on cards of different multipliers are compared
 *   by cross-multiplying (`a × mB` vs `b × mA`), never by the rounded display unit price: a ×6
 *   card one kuruş above another's price per unit rounds to the same display figure.
 * - **Stock is in units**: a seller offering 10 of a ×3 card offers 30. A missing stock figure
 *   stays missing; a seller's total counts only what is known and says when it is partial, or
 *   that nothing is known — Trendyol's page publishes no per-seller count (api-references §1.6).
 * - **A seller is one seller per marketplace.** Identity is the marketplace's seller id, falling
 *   back to the name only when the page gave no id. The same id on two marketplaces is two
 *   different sellers.
 * - **A card whose last look was not read** (a failure, or never looked at) is listed apart, so
 *   an empty table beside an unread card reads as "we could not look", not "nobody sells it".
 */
import {
  evaluateBand,
  unitPriceForDisplay,
  type BandBasis,
  type BandPriceSource,
  type BandStatus,
  type BrandProductPrices,
} from './band.js';

export interface UnitSellerOffer {
  readonly status: 'ok' | 'noOffers' | 'parseFailed' | 'fetchFailed';
  readonly rank: number | null;
  readonly sellerRef: string | null;
  readonly sellerName: string | null;
  readonly price: bigint | null;
  readonly finalPrice: bigint | null;
  readonly offeredStock: number | null;
}

export interface UnitSellerCard {
  readonly trackedProductId: string;
  readonly marketplaceCode: string;
  readonly unitMultiplier: number;
  /** The card's latest stored look: its offers, its lone `noOffers` row, its failure row, or none. */
  readonly offers: readonly UnitSellerOffer[];
}

export interface UnitSellerRow {
  readonly trackedProductId: string;
  readonly marketplaceCode: string;
  readonly unitMultiplier: number;
  readonly sellerKey: string;
  readonly sellerRef: string | null;
  readonly sellerName: string | null;
  readonly isBuybox: boolean;
  /** The card price the verdict used — `finalPrice`, else `price`. */
  readonly cardPrice: bigint;
  readonly priceSource: BandPriceSource;
  /** Display only, rounded half-up — never compared (§2.2). */
  readonly unitPriceForDisplay: bigint;
  /** `offeredStock × multiplier`; `null` when the page gave no stock. */
  readonly units: number | null;
  readonly status: BandStatus;
  readonly basis: BandBasis | null;
}

export interface UnitSellerSummary {
  readonly sellerKey: string;
  readonly marketplaceCode: string;
  readonly sellerRef: string | null;
  readonly sellerName: string | null;
  readonly offerCount: number;
  /** Sum of the known unit stocks. Meaningless when `unitsKnown` is false. */
  readonly units: number;
  /** `false` when none of this seller's offers gave a stock — Trendyol publishes none (api-references §1.6). */
  readonly unitsKnown: boolean;
  /** `true` when at least one of this seller's offers gave no stock, so `units` is a floor. */
  readonly unitsPartial: boolean;
  readonly holdsBuybox: boolean;
  readonly belowMin: boolean;
  readonly aboveMax: boolean;
}

export type UnitSellerCardState = 'offers' | 'noOffers' | 'unread';

export interface UnitSellerView {
  /** Cheapest per unit first. */
  readonly rows: readonly UnitSellerRow[];
  /** One per seller, in the order of each seller's cheapest offer. */
  readonly sellers: readonly UnitSellerSummary[];
  /** What each card's last look said, so the screen can name the cards it could not read. */
  readonly cards: ReadonlyMap<string, UnitSellerCardState>;
}

function sellerKey(marketplaceCode: string, offer: UnitSellerOffer): string {
  return offer.sellerRef !== null && offer.sellerRef !== ''
    ? `${marketplaceCode}:id:${offer.sellerRef}`
    : `${marketplaceCode}:name:${offer.sellerName ?? ''}`;
}

/** Negative when `a` is cheaper per unit than `b`. Exact: both sides are multiplied, nothing is divided. */
function compareUnitPrice(a: UnitSellerRow, b: UnitSellerRow): number {
  const left = a.cardPrice * BigInt(b.unitMultiplier);
  const right = b.cardPrice * BigInt(a.unitMultiplier);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function buildUnitSellerView(
  prices: BrandProductPrices,
  cards: readonly UnitSellerCard[],
): UnitSellerView {
  const rows: UnitSellerRow[] = [];
  const cardStates = new Map<string, UnitSellerCardState>();

  for (const card of cards) {
    const ok = card.offers.filter((o) => o.status === 'ok');
    if (ok.length > 0) cardStates.set(card.trackedProductId, 'offers');
    else if (card.offers.some((o) => o.status === 'noOffers')) cardStates.set(card.trackedProductId, 'noOffers');
    else cardStates.set(card.trackedProductId, 'unread');

    for (const offer of ok) {
      const verdict = evaluateBand(prices, card.unitMultiplier, { price: offer.price, finalPrice: offer.finalPrice });
      // `evaluateBand` returns no price for a missing or non-positive one: a bad read, not an offer.
      if (verdict.observedPrice === null || verdict.priceSource === null) continue;
      rows.push({
        trackedProductId: card.trackedProductId,
        marketplaceCode: card.marketplaceCode,
        unitMultiplier: card.unitMultiplier,
        sellerKey: sellerKey(card.marketplaceCode, offer),
        sellerRef: offer.sellerRef,
        sellerName: offer.sellerName,
        isBuybox: offer.rank === 1,
        cardPrice: verdict.observedPrice,
        priceSource: verdict.priceSource,
        unitPriceForDisplay: unitPriceForDisplay(verdict.observedPrice, card.unitMultiplier),
        units: offer.offeredStock === null ? null : offer.offeredStock * card.unitMultiplier,
        status: verdict.status,
        basis: verdict.basis,
      });
    }
  }

  rows.sort((a, b) => {
    const byPrice = compareUnitPrice(a, b);
    if (byPrice !== 0) return byPrice;
    if (a.isBuybox !== b.isBuybox) return a.isBuybox ? -1 : 1;
    return (a.sellerName ?? '').localeCompare(b.sellerName ?? '', 'tr');
  });

  const summaries = new Map<string, UnitSellerSummary>();
  for (const row of rows) {
    const seen = summaries.get(row.sellerKey);
    summaries.set(row.sellerKey, {
      sellerKey: row.sellerKey,
      marketplaceCode: row.marketplaceCode,
      sellerRef: row.sellerRef,
      sellerName: seen?.sellerName ?? row.sellerName,
      offerCount: (seen?.offerCount ?? 0) + 1,
      units: (seen?.units ?? 0) + (row.units ?? 0),
      unitsKnown: (seen?.unitsKnown ?? false) || row.units !== null,
      unitsPartial: (seen?.unitsPartial ?? false) || row.units === null,
      holdsBuybox: (seen?.holdsBuybox ?? false) || row.isBuybox,
      belowMin: (seen?.belowMin ?? false) || row.status === 'belowMin',
      aboveMax: (seen?.aboveMax ?? false) || row.status === 'aboveMax',
    });
  }

  return { rows, sellers: [...summaries.values()], cards: cardStates };
}
