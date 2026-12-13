/**
 * One competitor, in **both** the reports that know about them (doc 06 §6 and §12.4).
 *
 * Two archives record a seller and they answer different questions:
 *
 * - `competitor_observations` ⋈ `listings` — "what does this seller do on the products **we
 *   sell**". That is the `listings` half below, and it is the whole of what this route returned
 *   until 2026-08-29.
 * - `tracked_product_observations` ⋈ `tracked_products` — "what does this seller do on the
 *   products of the **brands we watch**". That is the `trackedProducts` half.
 *
 * Returning only the first made this page answer a question nobody had asked. The brand-audit
 * findings screen links a seller here — "Periko Petshop held the buybox on 5 products" — and on
 * a brand-owner install that seller very often sells none of *our* items, so the page came up
 * empty and read as lost data. It was not: the five products were in the other archive the whole
 * time. Both halves ship now, each labelled with what it covers, and each with an empty state
 * that says what its own emptiness means rather than leaving a bare table.
 *
 * Manual groups cover both reports. Automatic identity matches expand only the brand report.
 * Keep all amounts, policies and operator edits tied to the correct marketplace account.
 */
import { NextResponse } from 'next/server';
import {
  brandReportsRepo,
  brandProductsRepo,
  sqliteSchema,
  postgresSchema,
  catalogRepo,
  competitorReportsRepo,
  competitorSellersRepo,
  sellerIdentitiesRepo,
  watchedBrandsRepo,
} from '@buybox/db';
import { and, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { readCompanyDirectory } from '@/lib/server/company-directory';
import { withBrand } from '@/lib/product-name';
import { getAppDb } from '@/lib/server/db';
import { withPermission } from '@/lib/server/auth/guard';

const DEFAULT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Row cap on the tracked-product half.
 *
 * The listings half needs none — it is bounded by how many listings we sell — but a seller on
 * the brand side can appear on a whole swept catalogue (4,863 products for Royal Canin), and
 * this feeds a table the browser renders in one go. Rows come back newest-seen first, so the cut
 * falls on the stalest end, and the response says whether it fell at all so the screen can admit
 * it rather than imply the list is complete.
 */
const TRACKED_ROW_LIMIT = 500;

async function getHandler(
  request: Request,
  { params }: { params: Promise<{ marketplace: string; ref: string }> },
) {
  const { marketplace, ref } = await params;
  const search = new URL(request.url).searchParams;
  const appDb = getAppDb();
  const nowMs = Date.now();

  const untilMs = search.get('untilMs') ? Number(search.get('untilMs')) : nowMs;
  const sinceMs = search.get('sinceMs') ? Number(search.get('sinceMs')) : untilMs - DEFAULT_WINDOW_MS;

  const identity = await competitorSellersRepo.getCompetitorSeller(appDb, marketplace, ref);
  const manualMembers = await competitorSellersRepo.expandSellerGroup(appDb, marketplace, ref);
  const peers = identity && !identity.groupId && appDb.dialect === 'postgres'
    ? (await readCompanyDirectory(appDb)).automaticPeers(marketplace, ref)
    : [];
  const members = peers.length
    ? peers.map(({ marketplaceCode, sellerRef }) => ({ marketplaceCode, sellerRef }))
    : manualMembers;
  const groups = await competitorSellersRepo.listSellerGroups(appDb);
  const group = identity?.groupId ? groups.find((g) => g.id === identity.groupId) : undefined;

  // A group spans marketplaces, so the breakdown must not be pinned to one. A single ungrouped
  // seller expands to itself, and `expandSellerGroup` guarantees that, so there is no branch.
  const refs = [...new Set(manualMembers.map((m) => m.sellerRef))];
  const marketplaceCode = group ? undefined : marketplace;

  /**
   * `?watchedBrandId=` narrows the tracked half to one watched brand — what the findings screen
   * passes, so an operator arriving from "5 üründe hep buybox" lands on that brand's rows rather
   * than on the seller's whole footprint. Absent means **every watched brand**, which is the
   * default the screen opens with: "what is this firm doing across everything we watch" is the
   * question the audit is actually for, and narrowing is the operator's to ask for.
   */
  const watchedBrandId = search.get('watchedBrandId')?.trim() || undefined;

  const [listings, coverage, trackedProducts, watchedBrands] = await Promise.all([
    competitorReportsRepo.sellerListingBreakdown(appDb, { sinceMs, untilMs, marketplaceCode }, refs),
    competitorReportsRepo.coverageInRange(appDb, { sinceMs, untilMs, marketplaceCode }),
    brandReportsRepo.sellerTrackedProductBreakdown(
      appDb,
      {
        sinceMs,
        untilMs,
        marketplaceCode: peers.length ? undefined : marketplaceCode,
        watchedBrandIds: watchedBrandId ? [watchedBrandId] : undefined,
        linkedBrandAt: untilMs,
      },
      // Scope by (marketplace, ref), including automatically matched accounts.
      members,
      TRACKED_ROW_LIMIT,
    ),
    // Every watched brand, not only the ones this seller appears on: the filter has to be able
    // to express "show me Whiskas" and get an honest empty answer, which a dropdown built from
    // the seller's own rows could never do.
    watchedBrandsRepo.listWatchedBrands(appDb),
  ]);

  // Review 2026-11-25 O9: the resolved firm, so this page does not need Marka Satıcıları to show it.
  const firm = identity ? await sellerIdentitiesRepo.getSellerIdentity(appDb, identity.id) : undefined;

  const brandNames = await catalogRepo.brandNamesByListingIds(
    appDb,
    listings.map((l) => l.listingId),
  );

  const links = await brandProductsRepo.cardLinksForTrackedProducts(
    appDb,
    trackedProducts.map((t) => t.trackedProductId),
  );
  const means = new Map<string, { seller: number | null; buybox: number | null }>();
  if (trackedProducts.length && members.length) {
    if (appDb.dialect === 'postgres') {
      const o = postgresSchema.trackedProductObservations;
      const p = postgresSchema.trackedProducts;
      const seller = or(
        ...members.map((m) => and(eq(p.marketplaceCode, m.marketplaceCode), eq(o.sellerRef, m.sellerRef))),
      );
      const price = sql`${o.price}::numeric`;
      const rows = await appDb.db
        .select({
          id: o.trackedProductId,
          seller: sql<number | null>`avg(case when ${seller} then ${price} end)::float8`,
          buybox: sql<number | null>`avg(case when ${o.rank} = 1 then ${price} end)::float8`,
        })
        .from(o)
        .innerJoin(p, eq(p.id, o.trackedProductId))
        .where(
          and(
            inArray(
              o.trackedProductId,
              trackedProducts.map((t) => t.trackedProductId),
            ),
            eq(o.status, 'ok'),
            gte(o.observedAt, sinceMs),
            lte(o.observedAt, untilMs),
            sql`${o.price} > 0`,
          ),
        )
        .groupBy(o.trackedProductId);
      for (const row of rows) means.set(row.id, row);
    } else if (appDb.dialect === 'sqlite') {
      const o = sqliteSchema.trackedProductObservations;
      const p = sqliteSchema.trackedProducts;
      const seller = or(
        ...members.map((m) => and(eq(p.marketplaceCode, m.marketplaceCode), eq(o.sellerRef, m.sellerRef))),
      );
      const price = sql`cast(substr(${o.price}, 2) as integer)`;
      const rows = await appDb.db
        .select({
          id: o.trackedProductId,
          seller: sql<number | null>`avg(case when ${seller} then ${price} end)`,
          buybox: sql<number | null>`avg(case when ${o.rank} = 1 then ${price} end)`,
        })
        .from(o)
        .innerJoin(p, eq(p.id, o.trackedProductId))
        .where(
          and(
            inArray(
              o.trackedProductId,
              trackedProducts.map((t) => t.trackedProductId),
            ),
            eq(o.status, 'ok'),
            gte(o.observedAt, sinceMs),
            lte(o.observedAt, untilMs),
            sql`substr(${o.price}, 1, 1) = '1'`,
          ),
        )
        .groupBy(o.trackedProductId);
      for (const row of rows) means.set(row.id, row);
    }
  }

  return NextResponse.json({
    filters: { sinceMs, untilMs, watchedBrandId: watchedBrandId ?? null },
    seller: {
      marketplaceCode: marketplace,
      sellerRef: ref,
      // Falls back to the name on the offers themselves. `competitor_sellers` is only filled
      // by scrapes from Phase 10A onward, so an archive predating it knows the name perfectly
      // well while having no durable record to read it from — showing a bare merchant id there
      // would be losing information we hold. The tracked half is a fallback in its own right:
      // a brand-only seller has no listings row to take a name from at all.
      sellerName:
        identity?.sellerName ?? listings[0]?.observedName ?? trackedProducts[0]?.observedName ?? null,
      operatorNote: identity?.operatorNote ?? null,
      firstSeenAt: identity?.firstSeenAt ?? null,
      lastSeenAt: identity?.lastSeenAt ?? null,
      // Absent when the archive predates Phase 10A: figures below still work (they come from
      // the observations), but there is no durable record to attach a note or a group to yet.
      isKnown: identity !== undefined,
    },
    identity: firm
      ? {
          officialName: firm.officialName,
          taxNumber: firm.taxNumber,
          taxOffice: firm.taxOffice,
          cityName: firm.cityName,
          registeredEmailAddress: firm.registeredEmailAddress,
          resolvedAt: Number(firm.resolvedAt),
        }
      : null,
    group: group ? { id: group.id, displayName: group.displayName, note: group.note } : null,
    groupMembers: members,
    automaticStores: peers.map(({ marketplaceCode, sellerRef, name }) => ({
      marketplaceCode,
      sellerRef,
      sellerName: name,
    })),
    listings: listings.map((l) => ({
      listingId: l.listingId,
      marketplaceListingId: l.marketplaceListingId,
      productName: withBrand(l.productName, brandNames.get(l.listingId)),
      baseStockCode: l.baseStockCode,
      ourPrice: l.ourPrice.toString(),
      observationCount: l.observationCount,
      buyboxCount: l.buyboxCount,
      avgRank: l.avgRank,
      minPrice: l.minPrice?.toString() ?? null,
      maxPrice: l.maxPrice?.toString() ?? null,
      firstSeenAt: l.firstSeenAt,
      lastSeenAt: l.lastSeenAt,
    })),
    /** The brand-audit half — products of the brands we watch, whether or not we sell them. */
    trackedProducts: trackedProducts.map((t) => {
      const stock = links.get(t.trackedProductId);
      const psf =
        stock && stock.referencePrice > 0n ? stock.referencePrice * BigInt(stock.unitMultiplier) : null;
      const averages = means.get(t.trackedProductId);
      const mean = averages?.seller ?? undefined;
      const buybox = averages?.buybox ?? null;
      const delta = mean !== undefined && psf !== null ? mean - Number(psf) : null;
      return {
        trackedProductId: t.trackedProductId,
        marketplaceCode: t.marketplaceCode,
        // `Marka - Ürün Adı`, exactly as `/tracked-products` renders it (R-UI-14), so the same
        // product reads the same on both screens.
        productLabel: withBrand(t.productLabel, t.brandName),
        watchedBrandId: t.watchedBrandId,
        observationCount: t.observationCount,
        buyboxCount: t.buyboxCount,
        cheapestCount: t.cheapestCount,
        brandProductId: stock?.brandProductId ?? null,
        sellerMean: mean === undefined ? null : String(Math.round(mean)),
        buyboxMean: buybox === null ? null : String(Math.round(buybox)),
        buyboxDeviationPct:
          mean !== undefined && buybox !== null && buybox > 0 ? ((mean - buybox) * 100) / buybox : null,
        cardPsf: psf?.toString() ?? null,
        difference: delta === null ? null : String(Math.round(delta)),
        psfDeviationPct: delta !== null && psf !== null ? (delta * 100) / Number(psf) : null,
        minPrice: t.minPrice?.toString() ?? null,
        maxPrice: t.maxPrice?.toString() ?? null,
        firstSeenAt: t.firstSeenAt,
        lastSeenAt: t.lastSeenAt,
      };
    }),
    // Said plainly rather than left for the operator to infer from a suspiciously round count.
    trackedTruncated: trackedProducts.length === TRACKED_ROW_LIMIT,
    watchedBrands: watchedBrands.map((b) => ({
      id: b.id,
      label: b.label,
      marketplaceCode: b.marketplaceCode,
    })),
    coverage,
  });
}

export const GET = withPermission('view', getHandler);
