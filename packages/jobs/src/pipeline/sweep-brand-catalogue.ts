/**
 * `SweepBrandCatalogue` — enumerates every product a marketplace lists under each watched
 * brand, and writes them to `tracked_products` (api-references §1.7, doc 06).
 *
 * ```
 * for each active watched brand on this marketplace:
 *     for each of its two selectors (brand id, search term):
 *         page until a page comes back empty
 *     union the two results, flagging which selector(s) found each product
 *     upsert into tracked_products
 *     record the sweep on the watched brand
 * ```
 *
 * ⚠️ **Reporting only.** `Reprice` and `ObserveBuybox` read `listings`; nothing here writes
 * there. Turning this job off leaves repricing entirely unaffected, and it ships disabled for
 * the same reason `ScrapeCompetitors` does — scraping is an explicit business decision
 * (api-references §1.6).
 *
 * ## Why both selectors are always swept
 *
 * A watched brand carries a marketplace brand id *and* a search term, and this job runs both
 * even though they mostly return the same products. For Whiskas both returned 887, but the
 * search side included 8 rows in categories like *Halı* and *Ahşap Boya & Vernik* — products
 * carrying the brand's name that the marketplace does not attribute to the brand. That
 * difference is the brand-abuse signal the audit exists to surface, so neither selector is
 * allowed to be "the" one and the per-product `viaBrandRef` / `viaSearchTerm` flags record
 * which found what.
 *
 * ⚠️ **The comparison is only as good as the passes are complete.** A pass that misses a
 * product writes it as found by the *other* selector, which for `viaSearchTerm` alone is the
 * misuse finding itself. Trendyol's relevance ordering is recomputed per request and made deep
 * paging lose 18% of a large brand until `sst` was pinned (api-references §1.7, 2026-08-29);
 * every one of the 208 rows that flagged for Royal Canin was a paging artefact. Hence
 * `noteIncompleteSweep` below: a pass that ends short of the marketplace's own count is
 * recorded, because its flags are not evidence.
 *
 * ## Why paging stops on data, not on a count
 *
 * `totalProducts` is the marketplace's own claim and has been measured to disagree slightly
 * with the number of cards actually served. The loop therefore runs until a page comes back
 * empty or the site explicitly marks the last page. Trendyol returns 404 past the last page
 * (page 38 of Whiskas' 37, page 210 of Royal Canin's 203, measured 2026-08-27/28). `maxPages`
 * is a runaway guard, not the expected exit.
 */
import type { BrandCatalogueProduct, BrandCatalogueQuery, IBrandCatalogueSource } from '@buybox/adapters';
import { BrandCatalogueError } from '@buybox/adapters';
import type { MarketplaceCode } from '@buybox/core';
import { eventsRepo, jobsRepo, newId, trackedProductsRepo, watchedBrandsRepo } from '@buybox/db';
import { z } from 'zod';
import { getBrandCatalogueSource } from '../brand-catalogue-source-registry.js';
import { DEFAULT_MAX_ATTEMPTS, type JobContext, type JobResult } from '../job.js';
import { SCRAPE_BRAND_SELLERS_JOB } from './scrape-brand-sellers.js';

export const SWEEP_BRAND_CATALOGUE_JOB = 'SweepBrandCatalogue';

/**
 * A ceiling on pages per selector, not a target.
 *
 * 400 is roughly twice Royal Canin's measured 203 pages — comfortably above the largest brand
 * seen, and still low enough that a frontend change which stopped returning empty pages costs
 * one job run rather than an unbounded crawl. Hitting it is recorded as a truncated sweep,
 * never silently accepted, because a silently truncated catalogue looks exactly like a brand
 * that shrank.
 */
export const SWEEP_MAX_PAGES_PER_SELECTOR = 400;

/**
 * How far under the marketplace's own `total` a selector may land before the sweep is called
 * incomplete.
 *
 * Not zero: `total` is Trendyol's claim and has been measured to drift by a handful of products
 * against the cards actually served, and a brand really does gain and lose listings during the
 * minutes a sweep takes. 2% is comfortably above that and far below the 18% a lossy pass
 * produced (api-references §1.7).
 */
export const SWEEP_COMPLETENESS_TOLERANCE = 0.02;

export const SweepBrandCataloguePayloadSchema = z.object({
  marketplaceCode: z.enum(['trendyol', 'hepsiburada']),
  /** Restrict the run to one brand — what the "Şimdi tara" button on a brand sends. */
  watchedBrandId: z.string().optional(),
  /**
   * Follow each brand this run sweeps with a whole-brand seller scrape (`ScrapeBrandSellers`,
   * doc 07 §7.3) — the second half of the brand screen's "Şimdi tara".
   *
   * Off by default, and the cadence path never sets it. The sweep is the cheap tier (a page per
   * 24 products) and the seller scrape is the expensive one (a page per product); folding the
   * second into the first unconditionally would turn a nightly catalogue pass over three brands
   * into a nightly crawl of 6,400 product pages. It is set only when an operator has asked for
   * that brand *now*, which is the explicit decision api-references §1.6 wants.
   */
  scrapeSellersAfter: z.boolean().default(false),
  maxPagesPerSelector: z.number().int().min(1).default(SWEEP_MAX_PAGES_PER_SELECTOR),
});

export type SweepBrandCataloguePayload = z.infer<typeof SweepBrandCataloguePayloadSchema>;

interface SelectorSweep {
  readonly products: readonly BrandCatalogueProduct[];
  readonly totalProducts: number | null;
  readonly pagesFetched: number;
  readonly truncated: boolean;
  /** Cards the relevance filter dropped; 0 when the pass had no filter. */
  readonly skipped?: number;
}

/** Lower-cases with Turkish rules, strips diacritics and everything that is not a letter or digit. */
function foldForMatch(text: string): string {
  return text
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Whether a card the **search term** returned is about the term at all (review 2026-11-25 Y2).
 *
 * Trendyol's search is fuzzy: a term with no exact brand behind it answers with whatever it
 * finds close, and "testmarka" brought 4,911 saws, drills and knives into tracking — each one
 * scraped, each one reported. The search pass exists to find two things: our own products
 * listed without our brand id, and other brands' cards that carry our name in their title (the
 * misuse finding). Both carry the term in the storefront brand or in the title; a card that
 * carries it in neither is the fuzzy match and nothing else.
 *
 * This is a **relevance** test, not data: no price, rank or seller is derived from the text,
 * which is what CLAUDE.md forbids. A card stating neither field is kept rather than guessed away.
 */
export function isRelevantToSearchTerm(product: BrandCatalogueProduct, searchTerm: string): boolean {
  const term = foldForMatch(searchTerm);
  if (term === '') return true;
  if (product.brandName === null && product.name === null) return true;
  return [product.brandName, product.name].some((text) => text !== null && foldForMatch(text).includes(term));
}

/**
 * The brand the cards of a page overwhelmingly carry, by their own storefront brand id.
 * `null` when no card states a brand at all.
 */
export function dominantBrand(
  products: readonly BrandCatalogueProduct[],
): { readonly brandRef: string; readonly brandName: string | null; readonly count: number } | null {
  const counts = new Map<string, { brandName: string | null; count: number }>();
  for (const product of products) {
    if (product.brandRef === null) continue;
    const entry = counts.get(product.brandRef) ?? { brandName: product.brandName, count: 0 };
    entry.count += 1;
    counts.set(product.brandRef, entry);
  }
  let best: { brandRef: string; brandName: string | null; count: number } | null = null;
  for (const [brandRef, { brandName, count }] of counts) {
    if (best === null || count > best.count) best = { brandRef, brandName, count };
  }
  return best;
}

/**
 * The brand-id pass answered with a catalogue that is not the brand it was asked for.
 *
 * Trendyol does **not** reject a storefront brand id it does not recognise: `wb=106105` — a
 * one-digit typo of Orijen's `106165` — answered 200 with an 8,107-product Under Armour
 * catalogue whose every card carried `webBrands[0].id` 104189 (measured 2026-09-26). Paged to
 * exhaustion and written as tracked products, that is thousands of unrelated rows flagged as
 * "found by the brand id", in a production install. The cards state their own brand, so the
 * first page is enough to refuse the pass before it costs 200 more requests.
 */
export class BrandRefMismatchError extends Error {
  constructor(
    readonly requestedBrandRef: string,
    readonly observed: { readonly brandRef: string | null; readonly brandName: string | null },
    readonly suggested: { readonly brandRef: string; readonly brandName: string | null } | null = null,
  ) {
    super(
      `marka id ${requestedBrandRef} returned products of another brand ` +
        `(${observed.brandName ?? '?'} · ${observed.brandRef ?? '?'})`,
    );
    this.name = 'BrandRefMismatchError';
  }
}

/**
 * Whether a brand-id page belongs to the brand that was asked for. Cards that state no brand
 * are not evidence of a storefront id. When none is usable (Hepsiburada or Trendyol
 * repeating its internal id), require an exact brand name on a strict majority of cards.
 * A real contradictory storefront id still wins over a matching display name.
 */
export function brandRefMismatch(
  requestedBrandRef: string,
  products: readonly BrandCatalogueProduct[],
  brandLabel?: string,
): { readonly brandRef: string | null; readonly brandName: string | null } | null {
  const known = products.filter((product) => product.brandRef !== null);
  if (known.length === 0) {
    if (brandLabel === undefined || products.length === 0) return null;
    const expected = foldForMatch(brandLabel);
    const matching = products.filter((p) => expected && foldForMatch(p.brandName ?? '') === expected);
    if (matching.length * 2 > products.length) return null;
    const foreign = products.find((p) => p.brandName && foldForMatch(p.brandName) !== expected);
    return { brandRef: null, brandName: foreign?.brandName ?? null };
  }
  const matching = known.filter((product) => product.brandRef === requestedBrandRef).length;
  if (matching * 2 >= known.length) return null;
  const dominant = dominantBrand(known);
  return dominant === null ? null : { brandRef: dominant.brandRef, brandName: dominant.brandName };
}

/**
 * Pages one selector to exhaustion.
 *
 * For a brand-id query, the first page is checked against the requested id before any further
 * page is fetched — see `BrandRefMismatchError`.
 *
 * @throws {BrandCatalogueError} — the caller decides what a failed selector means for the
 * brand as a whole. It never escalates past that: a sweep failure must not fail the job.
 * @throws {BrandRefMismatchError} when a brand-id pass answers with another brand's catalogue.
 */
export async function sweepSelector(
  source: IBrandCatalogueSource,
  query: BrandCatalogueQuery,
  maxPages: number,
  onPage?: (pageIndex: number, running: number) => void,
  relevant?: (product: BrandCatalogueProduct) => boolean,
): Promise<SelectorSweep> {
  const products: BrandCatalogueProduct[] = [];
  let totalProducts: number | null = null;
  let lastPage: number | null = null;
  let pagesFetched = 0;
  let skipped = 0;
  const requestedBrandRef = query.brandRef?.trim() || null;
  const expected = query.brandLabel ? foldForMatch(query.brandLabel) : '';

  for (let pageIndex = 1; pageIndex <= maxPages; pageIndex += 1) {
    const page = await source.fetchPage(query, pageIndex);
    pagesFetched += 1;
    if (totalProducts === null) totalProducts = page.totalProducts;
    if (page.lastPage != null && Number.isInteger(page.lastPage) && page.lastPage >= pageIndex) {
      lastPage = page.lastPage;
    }
    if (page.products.length === 0) {
      return { products, totalProducts, pagesFetched, truncated: false, skipped };
    }
    if (pageIndex === 1 && requestedBrandRef !== null) {
      const foreign = brandRefMismatch(requestedBrandRef, page.products, query.brandLabel);
      if (foreign !== null) throw new BrandRefMismatchError(requestedBrandRef, foreign);
    }
    if (relevant !== undefined) {
      const kept = page.products.filter(relevant);
      skipped += page.products.length - kept.length;
      if (kept.length === 0) {
        // The fuzzy tail: search results are ordered by relevance, so a page with nothing about
        // the term means the rest is the same. Stopping here is what turns 4,911 requests' worth
        // of pages into two. The marketplace's total counted the tail too, so it is no claim
        // this pass can be held to — `null`, not a shortfall.
        return { products, totalProducts: null, pagesFetched, truncated: false, skipped };
      }
      products.push(...kept);
    } else if (requestedBrandRef && expected) {
      // Do not attribute unrelated sponsored cards to the brand just because its page passed.
      const kept = page.products.filter((p) =>
        p.brandRef === null ? foldForMatch(p.brandName ?? '') === expected : p.brandRef === requestedBrandRef,
      );
      skipped += page.products.length - kept.length;
      products.push(...kept);
    } else {
      products.push(...page.products);
    }
    onPage?.(pageIndex, products.length);
    if (lastPage === pageIndex) {
      return { products, totalProducts, pagesFetched, truncated: false, skipped };
    }
  }
  return { products, totalProducts, pagesFetched, truncated: true, skipped };
}

/**
 * Merges the two selectors' results into one row per product, carrying which selector(s) found
 * it. The brand-id pass wins on field values where both saw the product — arbitrary, since the
 * payload is the same shape either way, but fixed so the result does not depend on ordering.
 */
export function mergeSelectorResults(
  fromBrandRef: readonly BrandCatalogueProduct[],
  fromSearchTerm: readonly BrandCatalogueProduct[],
): {
  readonly product: BrandCatalogueProduct;
  readonly viaBrandRef: boolean;
  readonly viaSearchTerm: boolean;
}[] {
  const merged = new Map<
    string,
    { product: BrandCatalogueProduct; viaBrandRef: boolean; viaSearchTerm: boolean }
  >();
  for (const product of fromSearchTerm) {
    merged.set(product.productRef, { product, viaBrandRef: false, viaSearchTerm: true });
  }
  for (const product of fromBrandRef) {
    const existing = merged.get(product.productRef);
    merged.set(product.productRef, {
      product,
      viaBrandRef: true,
      viaSearchTerm: existing?.viaSearchTerm ?? false,
    });
  }
  return [...merged.values()];
}

/**
 * Describes a selector pass that ended short of the marketplace's own product count.
 *
 * Returns `null` when the marketplace made no claim (`totalProducts` is `null`, which is what a
 * brand with no pages at all looks like) — an unmade claim cannot be missed.
 */
export function completenessShortfall(
  selector: string,
  sweep: SelectorSweep,
): { readonly selector: string; readonly seen: number; readonly claimed: number } | null {
  const claimed = sweep.totalProducts;
  if (claimed === null || claimed <= 0) return null;
  // Distinct, not `products.length`: a lossy pass serves the same product on several pages, so
  // the raw card count can reach `total` while the catalogue behind it has holes.
  const seen = new Set(sweep.products.map((product) => product.productRef)).size;
  if (seen >= claimed * (1 - SWEEP_COMPLETENESS_TOLERANCE)) return null;
  return { selector, seen, claimed };
}

/**
 * The storefront brand id the search term's first page mostly carries — a suggestion for an
 * operator correcting a mistyped id, never applied automatically. A failure to fetch it only
 * loses the suggestion.
 */
async function suggestBrandRef(
  source: IBrandCatalogueSource,
  searchTerm: string,
): Promise<{ readonly brandRef: string; readonly brandName: string | null } | null> {
  try {
    const page = await source.fetchPage({ brandRef: null, searchTerm }, 1);
    const dominant = dominantBrand(page.products);
    return dominant === null ? null : { brandRef: dominant.brandRef, brandName: dominant.brandName };
  } catch {
    return null;
  }
}

async function sweepOneBrand(
  ctx: JobContext,
  source: IBrandCatalogueSource,
  brand: watchedBrandsRepo.WatchedBrandRow,
  maxPages: number,
  reportProgress: (currentItem: string) => void,
): Promise<{
  readonly productCount: number;
  readonly truncated: boolean;
  readonly incomplete: readonly {
    readonly selector: string;
    readonly seen: number;
    readonly claimed: number;
  }[];
}> {
  const nowMs = ctx.clock.nowMs();

  const hasBrandRef = brand.brandRef !== null && brand.brandRef.trim() !== '';
  const hasSearchTerm = brand.searchTerm !== null && brand.searchTerm.trim() !== '';
  let brandPageUnavailable = false;

  let byBrandRef: SelectorSweep = { products: [], totalProducts: null, pagesFetched: 0, truncated: false };
  let bySearchTerm: SelectorSweep = { products: [], totalProducts: null, pagesFetched: 0, truncated: false };

  if (hasBrandRef) {
    try {
      byBrandRef = await sweepSelector(
        source,
        { brandRef: brand.brandRef, brandLabel: brand.label, searchTerm: null },
        maxPages,
        (_page, running) => reportProgress(`${brand.label} · marka id · ${running} ürün`),
      );
      if (source.code === 'hepsiburada' && byBrandRef.products.length === 0) {
        throw new BrandCatalogueError('Marka sayfasında doğrulanmış ürün bulunamadı', 'parseFailed');
      }
    } catch (error) {
      if (
        source.code === 'hepsiburada' && hasSearchTerm &&
        (error instanceof BrandCatalogueError || error instanceof BrandRefMismatchError)
      ) {
        brandPageUnavailable = true;
        await noteSweepEvent(
          ctx,
          source.code,
          'BrandSweepIncomplete',
          `${brand.label} · Marka sayfası doğrulanamadı (${error.message}). Arama terimiyle devam ediliyor.`,
        );
      } else if (error instanceof BrandRefMismatchError && hasSearchTerm) {
        // Refuse a mistyped Trendyol id before any write. One search page may suggest a correction.
        throw new BrandRefMismatchError(
          error.requestedBrandRef,
          error.observed,
          await suggestBrandRef(source, brand.searchTerm!),
        );
      } else {
        throw error;
      }
    }
  }
  if (hasSearchTerm) {
    bySearchTerm = await sweepSelector(
      source,
      { brandRef: null, searchTerm: brand.searchTerm },
      maxPages,
      (_page, running) => reportProgress(`${brand.label} · arama · ${running} ürün`),
      (product) => isRelevantToSearchTerm(product, brand.searchTerm!),
    );
    if ((bySearchTerm.skipped ?? 0) > 0) {
      await noteSweepEvent(
        ctx,
        brand.marketplaceCode as MarketplaceCode,
        'BrandSweepIrrelevantSkipped',
        `${brand.label} · arama terimi "${brand.searchTerm}" ile gelen ${bySearchTerm.skipped} ürün ne markasında ne adında bu terimi taşıdığı için takibe alınmadı`,
      );
    }
  }

  const merged = mergeSelectorResults(byBrandRef.products, bySearchTerm.products);
  if (brandPageUnavailable && merged.length === 0) {
    throw new BrandCatalogueError('Marka sayfası ve arama sonuçları doğrulanamadı', 'parseFailed');
  }

  // Read the rating counts this sweep is about to overwrite. The rating history is
  // change-detected (`recordTrackedProductMetrics`), and `tracked_products.rating_count` is
  // where the previous value already lives — so the comparison costs one bounded read here
  // rather than a query against the history table per product.
  const before = await trackedProductsRepo.findTrackedProductsByRefs(
    ctx.appDb,
    brand.marketplaceCode,
    merged.map(({ product }) => product.productRef),
  );

  const brandShortfall = hasBrandRef ? completenessShortfall('marka id', byBrandRef) : null;
  const incompleteBrandPage = source.code === 'hepsiburada' &&
    (brandPageUnavailable || byBrandRef.truncated || brandShortfall !== null);
  // A missing or partial page cannot establish a search-only disagreement. Retain the
  // previous comparison for the same watched brand, never another brand's evidence.
  const discovery = (ref: string, viaBrandRef: boolean, viaSearchTerm: boolean) => {
    if (!incompleteBrandPage || viaBrandRef) return { viaBrandRef, viaSearchTerm };
    const prior = before.get(ref);
    if (prior?.watchedBrandId !== brand.id) return { viaBrandRef: false, viaSearchTerm: false };
    return { viaBrandRef: prior.viaBrandRef ?? false, viaSearchTerm: prior.viaSearchTerm ?? false };
  };

  await trackedProductsRepo.upsertSweptProducts(
    ctx.appDb,
    merged.map(({ product, viaBrandRef, viaSearchTerm }) => ({
      id: newId(),
      marketplaceCode: brand.marketplaceCode,
      productRef: product.productRef,
      // The card's link is site-relative; the source's base URL is not this job's to know, so
      // it is stored exactly as the payload gave it and resolved where it is used.
      productUrl: product.url ?? '',
      // The sweep's starting label only — never overwritten on a later sweep, so an operator's
      // own rename survives (see `upsertSweptProducts`).
      label: product.name ?? product.productRef,
      watchedBrandId: brand.id,
      ...discovery(product.productRef, viaBrandRef, viaSearchTerm),
      brandName: product.brandName,
      brandRef: product.brandRef,
      categoryRef: product.categoryRef,
      categoryName: product.categoryName,
      ratingCount: product.ratingCount,
      ratingAverage: product.ratingAverage,
      sweptAt: nowMs,
    })),
  );

  // Read back to resolve ids: `upsertSweptProducts` generates one for a new row and keeps the
  // existing one for a row already present, and no dialect this project supports can return
  // that portably (MySQL has no RETURNING). The history needs the id, so it is looked up.
  const after = await trackedProductsRepo.findTrackedProductsByRefs(
    ctx.appDb,
    brand.marketplaceCode,
    merged.map(({ product }) => product.productRef),
  );

  await trackedProductsRepo.recordTrackedProductMetrics(
    ctx.appDb,
    merged.flatMap(({ product }) => {
      const row = after.get(product.productRef);
      if (row === undefined) return [];
      return [
        {
          id: newId(),
          trackedProductId: row.id,
          observedAt: nowMs,
          ratingCount: product.ratingCount,
          ratingAverage: product.ratingAverage,
          // `undefined` for a product this sweep saw for the first time, which is what makes
          // its first reading a written sample rather than a comparison against nothing.
          previousRatingCount: before.get(product.productRef)?.ratingCount,
        },
      ];
    }),
  );

  // Only after the products are safely written: the recorded count must describe data that is
  // actually in the table, or the list screen reports a catalogue that was never stored.
  await watchedBrandsRepo.recordSweepResult(ctx.appDb, brand.id, nowMs, merged.length);

  const incomplete = [
    brandShortfall,
    hasSearchTerm ? completenessShortfall('arama', bySearchTerm) : null,
  ].filter((entry) => entry !== null);

  return {
    productCount: merged.length,
    truncated: byBrandRef.truncated || bySearchTerm.truncated,
    incomplete,
  };
}

/**
 * Records a sweep event, and swallows any failure to do so.
 *
 * `app_events.job_run_id` is a foreign key to `job_runs`, so a correlation id that does not
 * correspond to a run row — a direct invocation, a run whose row was pruned mid-flight — makes
 * the insert fail. That is a logging problem, and losing an entire completed sweep to one would
 * invert the priority: the catalogue is the work, the event is the note about it. This is the
 * same rule the rest of the reporting path follows — a failure here never escalates (doc 07 §7).
 */
async function noteSweepEvent(
  ctx: JobContext,
  marketplaceCode: MarketplaceCode,
  code: string,
  message: string,
): Promise<void> {
  try {
    await eventsRepo.logEvent(ctx.appDb, {
      id: newId(),
      at: ctx.clock.nowMs(),
      level: 'warn',
      marketplaceCode,
      listingId: null,
      jobRunId: ctx.correlationId,
      code,
      message,
      context: null,
    });
  } catch {
    // Deliberately silent: see the doc comment.
  }
}

/**
 * Enqueues the whole-brand seller scrape that follows a sweep, and never lets its failure fail
 * the sweep.
 *
 * Chained from inside the handler rather than enqueued alongside the sweep by the API, because
 * the seller scrape must see the products this sweep just wrote: the scheduler claims several
 * jobs per tick and does not order them, so two rows queued together would race, and a seller
 * scrape that won the race would read the brand as it was before the sweep.
 *
 * `notScrapedSinceMs` is stamped **here**, at the moment the brand's catalogue was written, so
 * every product of the brand — including ones the cadence rotation happened to read an hour ago
 * — is in scope. The operator asked for this brand's sellers now; "we looked recently" is the
 * cadence's standard, not theirs.
 *
 * Single-flight per brand, the same guard and the same reason as the sweep's own: a second
 * whole-brand scrape of one brand rewrites the same rows and halves the source's rate limit for
 * no gain. A press that lands while one is already running is dropped here rather than queued —
 * the sweep it followed still ran, and its products are still in the rotation.
 */
async function enqueueBrandSellerScrape(
  ctx: JobContext,
  brand: watchedBrandsRepo.WatchedBrandRow,
): Promise<void> {
  try {
    const active = await jobsRepo.countActiveJobsForPayloadField(
      ctx.appDb,
      SCRAPE_BRAND_SELLERS_JOB,
      'watchedBrandId',
      brand.id,
    );
    if (active > 0) return;

    const nowMs = ctx.clock.nowMs();
    await jobsRepo.enqueueJob(ctx.appDb, {
      id: newId(),
      jobName: SCRAPE_BRAND_SELLERS_JOB,
      payload: JSON.stringify({
        marketplaceCode: brand.marketplaceCode,
        watchedBrandId: brand.id,
        notScrapedSinceMs: nowMs,
      }),
      priority: 0,
      state: 'ready',
      runAfter: nowMs,
      lockedBy: null,
      lockedUntil: null,
      attempts: 0,
      // The default three, not the rescan's one: the run is measured in hours and its watermark
      // makes a retry resume rather than restart, so a worker restart mid-brand costs the
      // products in flight rather than the brand.
      maxAttempts: DEFAULT_MAX_ATTEMPTS,
      lastError: null,
      createdAt: nowMs,
      updatedAt: nowMs,
    });
  } catch (error) {
    // The catalogue is the work; the follow-up is a convenience. A queue write that fails must
    // not lose a completed sweep — it is recorded and the rotation still reaches the products.
    await noteSweepEvent(
      ctx,
      brand.marketplaceCode as MarketplaceCode,
      'BrandSellerScrapeNotQueued',
      `${brand.label} swept, but its seller scrape could not be queued: ${error instanceof Error ? error.message : String(error)} — the products are still in the ScrapeCompetitors rotation`,
    );
  }
}

export async function sweepBrandCatalogue(ctx: JobContext): Promise<JobResult> {
  const payload = SweepBrandCataloguePayloadSchema.parse(JSON.parse(ctx.payload));
  const marketplaceCode = payload.marketplaceCode as MarketplaceCode;

  const source = getBrandCatalogueSource(ctx.brandCatalogueSources, marketplaceCode);
  if (!source) {
    // A marketplace with no catalogue source is a supported configuration, not a failure —
    // the same rule `ScrapeCompetitors` follows for a missing competitor source.
    return { itemsTotal: 0, itemsOk: 0, itemsFailed: 0 };
  }

  const all = await watchedBrandsRepo.listWatchedBrands(ctx.appDb, { activeOnly: true });
  const due = all.filter(
    (brand) =>
      brand.marketplaceCode === marketplaceCode &&
      (payload.watchedBrandId === undefined || brand.id === payload.watchedBrandId),
  );

  let itemsOk = 0;
  let itemsFailed = 0;
  let done = 0;

  for (const brand of due) {
    try {
      const { productCount, truncated, incomplete } = await sweepOneBrand(
        ctx,
        source,
        brand,
        payload.maxPagesPerSelector,
        (currentItem) => ctx.reportProgress({ done, total: due.length, currentItem }),
      );
      itemsOk += 1;
      if (payload.scrapeSellersAfter) await enqueueBrandSellerScrape(ctx, brand);
      if (truncated) {
        // Recorded, never swallowed: a truncated sweep and a shrinking brand look identical in
        // the resulting data, and only this event distinguishes them.
        await noteSweepEvent(
          ctx,
          marketplaceCode,
          'BrandSweepTruncated',
          `${brand.label} sweep hit the ${payload.maxPagesPerSelector}-page ceiling — the catalogue may be incomplete`,
        );
      }
      for (const { selector, seen, claimed } of incomplete) {
        // Recorded rather than failed: an incomplete catalogue is still worth having, but its
        // `via_*` flags are not a brand-misuse finding and an operator has to be able to tell.
        await noteSweepEvent(
          ctx,
          marketplaceCode,
          'BrandSweepIncomplete',
          `${brand.label} · ${selector} returned ${seen} of the ${claimed} products the marketplace claims — treat this sweep's selector flags as unreliable`,
        );
      }
      void productCount;
    } catch (error) {
      // Per-brand failures are counted, never thrown: one brand's bad page must not fail the
      // run and make the queue retry every other brand's sweep with it (doc 07 §7).
      itemsFailed += 1;
      if (error instanceof BrandRefMismatchError) {
        const suggestion =
          error.suggested === null
            ? ''
            : ` — the search term's products carry ${error.suggested.brandName ?? '?'} · ${error.suggested.brandRef}; correct the brand id`;
        await noteSweepEvent(
          ctx,
          marketplaceCode,
          'BrandRefMismatch',
          `${brand.label} not swept: ${error.message}${suggestion}. Nothing was written — repricing is unaffected`,
        );
        done += 1;
        ctx.reportProgress({ done, total: due.length, currentItem: null });
        continue;
      }
      const reason =
        error instanceof BrandCatalogueError
          ? `${error.kind}: ${error.message}`
          : error instanceof Error
            ? error.message
            : String(error);
      await noteSweepEvent(
        ctx,
        marketplaceCode,
        'BrandSweepFailed',
        `${brand.label} sweep failed: ${reason} — repricing is unaffected`,
      );
    }
    done += 1;
    ctx.reportProgress({ done, total: due.length, currentItem: null });
  }

  return { itemsTotal: due.length, itemsOk, itemsFailed };
}
