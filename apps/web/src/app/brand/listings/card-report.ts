import {
  effectiveBand,
  estimateSellerProfit,
  evaluateBand,
  tariffProductKey,
  unitPriceForDisplay,
  type BandEvaluation,
  type SellerProfitMissing,
} from '@buybox/core';
import {
  bandViolationsRepo,
  brandProductsRepo,
  commissionTariffsRepo,
  trackedProductsRepo,
} from '@buybox/db';
import { readSellerProfitSettings } from '@/lib/server/seller-profit-settings';
import { marketSnapshot } from '@/lib/market-stats';
import { withBrand } from '@/lib/product-name';
import { getAppDb } from '@/lib/server/db';

interface ListingRow {
  id: string;
  marketplaceCode: string;
  productRef: string;
  productUrl: string | null;
  label: string;
  isActive: boolean;
  isFavourite: boolean;
  lastScrapedAt: number | null;
  sellerCount: number;
  buyboxSeller: string | null;
  buyboxPrice: string | null;
  /** Which field the band was judged on — the screen marks a coupon price as such (§5.1). */
  buyboxPriceSource: BandEvaluation['priceSource'];
  unitPrice: string | null;
  brandProduct: { id: string; name: string; unitMultiplier: number; isPrimary: boolean } | null;
  /** Per **unit**, so they read beside `unitPrice`. `null` on an unlinked favourite. */
  referencePrice: string | null;
  minPrice: string | null;
  upperBound: string | null;
  upperBoundIsReferencePrice: boolean;
  /** The card-scaled bound the verdict used — what a violation will store from 11.6. */
  cardUpperBound: string | null;
  cardMinPrice: string | null;
  bandStatus: BandEvaluation['status'];
  /**
   * _Açık ihlal_ (doc 17 §4.1, 11.6): since when the card's oldest **open** band violation has
   * been open, epoch ms, and its kind. `null` when none is open. This is the stored state, not
   * the live verdict beside it: the two agree after the card's next successful look.
   */
  openViolation: { kind: 'belowMin' | 'aboveMax'; since: number } | null;
  /**
   * The estimated profit of whoever holds the buybox (doc 17 §8) — reporting only. `null` on an
   * unlinked favourite (no product, so nothing to estimate) and whenever `profitMissing` says
   * which input is absent; amounts are kuruş strings.
   */
  profit: {
    commissionRate: number;
    /** `default` = Kâr Ayarları' default rate, used because no tariff applies (2026-11-23). */
    commissionSource: 'tariff' | 'default';
    commission: string;
    cargo: string;
    operation: string;
    fixedSaleFee: string;
    cost: string;
    profit: string;
    profitPct: number;
    breakEvenPrice: string | null;
  } | null;
  profitMissing: SellerProfitMissing | 'noBuyboxPrice' | null;
}

function oldestOpen(
  rows: readonly { kind: 'belowMin' | 'aboveMax'; firstSeenAt: number }[] | undefined,
): ListingRow['openViolation'] {
  if (!rows || rows.length === 0) return null;
  const oldest = rows.reduce((a, b) => (b.firstSeenAt < a.firstSeenAt ? b : a));
  return { kind: oldest.kind, since: oldest.firstSeenAt };
}

export type ReportCard = ListingRow;
type InputCard = NonNullable<Awaited<ReturnType<typeof trackedProductsRepo.getTrackedProduct>>>;
export async function cardReport(appDb: ReturnType<typeof getAppDb>, rows: readonly InputCard[]) {
  if (!rows.length) return [] as ListingRow[];
  const ids = rows.map((r) => r.id);
  const [links, openViolations, currentOffers] = await Promise.all([
    brandProductsRepo.cardLinksForTrackedProducts(appDb, ids),
    bandViolationsRepo.openViolationsForCards(appDb, ids),
    trackedProductsRepo.latestTrackedProductObservationsFor(appDb, ids),
  ]);

  // Read once per page, not per row: the tariffs in force now for this page's products, and the
  // desi table. Only Trendyol publishes a tariff workbook, so other marketplaces' cards have none.
  const nowMs = Date.now();
  const tariffKeys = rows.flatMap((row) => {
    const key = row.marketplaceCode === 'trendyol' ? tariffProductKey(links.get(row.id)?.barcode) : null;
    return key === null ? [] : [key];
  });
  const [tariffs, profitSettings] = await Promise.all([
    commissionTariffsRepo.currentTariffs(appDb, 'trendyol', tariffKeys, nowMs),
    readSellerProfitSettings(appDb),
  ]);

  const listings: ListingRow[] = rows.map((row) => {
    const latest = currentOffers.get(row.id) ?? [];
    const market = marketSnapshot(
      latest.map((o) => ({
        status: o.status,
        rank: o.rank,
        sellerName: o.sellerName,
        price: o.price?.toString() ?? null,
      })),
    );
    const link = links.get(row.id);
    const buybox = latest.find((o) => o.status === 'ok' && o.rank === 1) ?? null;

    /**
     * An unlinked favourite has no PSF, so it has no band and therefore no verdict — doc 17
     * §4.1 says its band columns show _—_ rather than a status. `evaluateBand` and
     * `effectiveBand` are only ever asked about a linked card.
     */
    const prices =
      link === undefined
        ? null
        : { referencePrice: link.referencePrice, minPrice: link.minPrice, maxPrice: link.maxPrice };
    const band: BandEvaluation | null =
      prices === null
        ? null
        : evaluateBand(
            prices,
            link!.unitMultiplier,
            buybox === null ? null : { price: buybox.price, finalPrice: buybox.finalPrice },
          );
    const unit = prices === null ? null : effectiveBand(prices);
    // The card's own price, judged or merely observed: the band's when there is one (it applied
    // the finalPrice rule), the market snapshot's buybox otherwise.
    const cardPrice = band?.observedPrice ?? market.buyboxPrice;

    // The profit estimate reads the buybox's shelf `price`, not the coupon price the band judges:
    // a coupon is the seller's own discount on one basket, while the tariff band is decided on the
    // listed price (doc 17 §8.3).
    let profit: ListingRow['profit'] = null;
    let profitMissing: ListingRow['profitMissing'] = null;
    if (link !== undefined) {
      const shelfPrice = buybox?.price ?? null;
      if (shelfPrice === null) {
        profitMissing = 'noBuyboxPrice';
      } else {
        const key = row.marketplaceCode === 'trendyol' ? tariffProductKey(link.barcode) : null;
        const result = estimateSellerProfit({
          price: shelfPrice,
          unitPrice: link.unitPrice,
          desi: link.desi,
          unitMultiplier: link.unitMultiplier,
          tiers: key === null ? null : (tariffs.get(key) ?? null),
          settings: profitSettings,
        });
        if (result.ok) {
          const e = result.estimate;
          profit = {
            commissionRate: e.commissionRate,
            commissionSource: e.commissionSource,
            commission: e.commission.toString(),
            cargo: e.cargo.toString(),
            operation: e.operation.toString(),
            fixedSaleFee: e.fixedSaleFee.toString(),
            cost: e.cost.toString(),
            profit: e.profit.toString(),
            profitPct: e.profitPct,
            breakEvenPrice: e.breakEvenPrice?.toString() ?? null,
          };
        } else {
          profitMissing = result.missing;
        }
      }
    }

    return {
      id: row.id,
      marketplaceCode: row.marketplaceCode,
      productRef: row.productRef,
      productUrl: row.productUrl ?? null,
      label: withBrand(row.label, row.brandName),
      isActive: row.isActive,
      isFavourite: row.isFavourite ?? false,
      lastScrapedAt: row.lastScrapedAt ?? null,
      sellerCount: market.sellerCount,
      buyboxSeller: market.buyboxSeller,
      buyboxPrice: cardPrice?.toString() ?? null,
      buyboxPriceSource: band?.priceSource ?? null,
      // Display only, and only where there is a multiplier to divide by (doc 17 §4.1).
      unitPrice:
        cardPrice === null || link === undefined
          ? null
          : unitPriceForDisplay(cardPrice, link.unitMultiplier).toString(),
      brandProduct: link
        ? {
            id: link.brandProductId,
            name: link.brandProductName,
            unitMultiplier: link.unitMultiplier,
            isPrimary: link.isPrimary,
          }
        : null,
      referencePrice: link?.referencePrice.toString() ?? null,
      minPrice: link?.minPrice?.toString() ?? null,
      upperBound: unit?.upper.toString() ?? null,
      upperBoundIsReferencePrice: unit?.upperIsReferencePrice ?? false,
      cardUpperBound: band?.band.upper.toString() ?? null,
      cardMinPrice: band?.band.lower?.toString() ?? null,
      bandStatus: band?.status ?? 'unknown',
      openViolation: oldestOpen(openViolations.get(row.id)),
      profit,
      profitMissing,
    };
  });

  return listings;
}
