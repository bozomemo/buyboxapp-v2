/**
 * `SweepBrandCatalogue` (api-references §1.7, doc 06).
 *
 * The last describe block is the module's own definition of done — turning the sweep off, or
 * running it with no source at all, must leave repricing untouched — asserted rather than
 * assumed, mirroring `scrape-competitors.test.ts`.
 */
import {
  BrandCatalogueError,
  HepsiburadaBrandCatalogueSource,
  TrendyolBrandCatalogueSource,
  type BrandCataloguePage,
  type BrandCatalogueProduct,
  type BrandCatalogueQuery,
  type IBrandCatalogueSource,
} from '@buybox/adapters';
import { eventsRepo, jobsRepo, newId, trackedProductsRepo, watchedBrandsRepo } from '@buybox/db';
import { Money } from '@buybox/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildBrandCatalogueSourceRegistry } from '../brand-catalogue-source-registry.js';
import { FakeClock } from '../clock.js';
import { buildAdapterRegistry } from '../adapter-registry.js';
import type { JobContext, JobProgress } from '../job.js';
import { createSqliteTestDb, NOW, seedMarketplace, type TestDb } from '../test-helpers.js';
import {
  brandRefMismatch,
  BrandRefMismatchError,
  completenessShortfall,
  isRelevantToSearchTerm,
  mergeSelectorResults,
  sweepBrandCatalogue,
  sweepSelector,
  SWEEP_BRAND_CATALOGUE_JOB,
} from './sweep-brand-catalogue.js';

function product(ref: string, overrides: Partial<BrandCatalogueProduct> = {}): BrandCatalogueProduct {
  return {
    productRef: ref,
    url: `/whiskas/urun-p-${ref}`,
    name: `Ürün ${ref}`,
    brandName: 'Whiskas',
    brandRef: '104703',
    categoryRef: '1030',
    categoryName: 'Kedi Kuru Maması',
    ratingCount: 12,
    ratingAverage: 4.5,
    price: Money.fromMajorUnitsString('908.00'),
    buyboxSellerRef: '575543',
    ...overrides,
  };
}

/**
 * A source driven by a per-selector list of pages. `byBrandRef` / `bySearchTerm` are indexed by
 * page number; a page index past the end returns empty, which is exactly what the real source
 * does for Trendyol's 404 past the last page.
 */
function fakeSource(options: {
  readonly byBrandRef?: readonly (readonly BrandCatalogueProduct[])[];
  readonly bySearchTerm?: readonly (readonly BrandCatalogueProduct[])[];
  readonly failOn?: (query: BrandCatalogueQuery, pageIndex: number) => BrandCatalogueError | undefined;
  readonly total?: number | null;
}): IBrandCatalogueSource & { readonly calls: { query: BrandCatalogueQuery; pageIndex: number }[] } {
  const calls: { query: BrandCatalogueQuery; pageIndex: number }[] = [];
  return {
    code: 'trendyol',
    calls,
    async fetchPage(query, pageIndex): Promise<BrandCataloguePage> {
      calls.push({ query, pageIndex });
      const failure = options.failOn?.(query, pageIndex);
      if (failure) throw failure;
      const pages = query.brandRef !== null ? (options.byBrandRef ?? []) : (options.bySearchTerm ?? []);
      return {
        marketplaceCode: 'trendyol',
        query,
        pageIndex,
        totalProducts: options.total ?? null,
        products: pages[pageIndex - 1] ?? [],
        fetchedUrl: 'https://www.trendyol.com/sr',
        observedAt: new Date(NOW),
        diagnostics: {
          parserVersion: '1.0.0',
          stateFound: true,
          dataFound: true,
          rawCardCount: (pages[pageIndex - 1] ?? []).length,
          droppedCount: 0,
        },
        fromCache: false,
      };
    },
  };
}

function hbPage(brand: string, skus: string[], currentPage = 1, lastPage?: number, total = skus.length) {
  const products = skus.map((sku) => ({ brand, variantList: [{ sku, name: 'Mama', url: '/p-' + sku }] }));
  const state = { data: { products, currentPage, lastPage, totalProductCount: total } };
  const inner = JSON.stringify(JSON.stringify(state)).slice(1, -1);
  return new Response(`<script>window.MORIA.PRODUCTLIST = { 'STATE': "${inner}" };</script>`);
}

describe('sweepSelector', () => {
  it('stops at the advertised last page even if the last response omits the page count', async () => {
    const urls: string[] = [];
    const source = new HepsiburadaBrandCatalogueSource({
      userAgent: 'test', burst: 4,
      fetchFn: async (url) => {
        urls.push(String(url));
        if (urls.length === 1) return hbPage('Orijen', ['A'], 1, 2, 2);
        if (urls.length === 2) return hbPage('Orijen', ['B'], 2, undefined, 2);
        throw new Error('unexpected extra page');
      },
    });
    const sweep = await sweepSelector(source, { brandRef: null, searchTerm: 'orijen' }, 2);
    expect(sweep.products.map((p) => p.productRef)).toEqual(['A', 'B']);
    expect(sweep.truncated).toBe(false);
    expect(urls).toHaveLength(2);
  });

  it('pages until a page comes back empty', async () => {
    const source = fakeSource({ byBrandRef: [[product('1'), product('2')], [product('3')]] });
    const result = await sweepSelector(source, { brandRef: '104703', searchTerm: null }, 400);
    expect(result.products.map((p) => p.productRef)).toEqual(['1', '2', '3']);
    // Two pages of data plus the empty third that ended the loop.
    expect(result.pagesFetched).toBe(3);
    expect(result.truncated).toBe(false);
  });

  it('stops at the page ceiling and says so', async () => {
    // A page generator that never runs out — what a frontend change that stopped returning
    // empty pages would look like. The guard must bound it and flag the result.
    const endless = fakeSource({ byBrandRef: Array.from({ length: 50 }, (_, i) => [product(String(i))]) });
    const result = await sweepSelector(endless, { brandRef: '104703', searchTerm: null }, 5);
    expect(result.pagesFetched).toBe(5);
    expect(result.truncated).toBe(true);
  });

  it('does not treat the marketplace total as the loop bound', async () => {
    // `total` claims 100; the pages actually hold 2. The loop must believe the data.
    const source = fakeSource({ byBrandRef: [[product('1'), product('2')]], total: 100 });
    const result = await sweepSelector(source, { brandRef: '104703', searchTerm: null }, 400);
    expect(result.products).toHaveLength(2);
  });
});

describe('brandRefMismatch', () => {
  const ua = { brandName: 'Under Armour', brandRef: '104189' };
  it.each([
    ['every card carries the requested brand', [product('1'), product('2')], null],
    ['a stray card of another brand is tolerated', [product('1'), product('2'), product('3', ua)], null],
    ['cards that state no brand are not evidence', [product('1', { brandRef: null })], null],
    ['a page of another brand is refused', [product('1', ua), product('2', ua)], { brandRef: '104189', brandName: 'Under Armour' }],
    ['a page mostly of another brand is refused', [product('1'), product('2', ua), product('3', ua)], { brandRef: '104189', brandName: 'Under Armour' }],
  ] as const)('%s', (_label, products, expected) => {
    expect(brandRefMismatch('104703', products)).toEqual(expected);
  });

  it('sweepSelector stops on the first page of a mismatched brand id', async () => {
    const source = fakeSource({ byBrandRef: [[product('1', ua)], [product('2', ua)]] });
    await expect(sweepSelector(source, { brandRef: '104703', searchTerm: null }, 400)).rejects.toBeInstanceOf(
      BrandRefMismatchError,
    );
    expect(source.calls).toHaveLength(1);
  });

  it('never checks a search-term pass, whose foreign brands are the finding', async () => {
    const source = fakeSource({ bySearchTerm: [[product('1', ua)]] });
    const result = await sweepSelector(source, { brandRef: null, searchTerm: 'whiskas' }, 400);
    expect(result.products).toHaveLength(1);
  });
});

describe('completenessShortfall', () => {
  const sweep = (refs: string[], totalProducts: number | null) => ({
    products: refs.map((ref) => product(ref)),
    totalProducts,
    pagesFetched: refs.length,
    truncated: false,
  });

  it('says nothing when the pass reached the count the marketplace claims', () => {
    expect(completenessShortfall('marka id', sweep(['1', '2', '3', '4'], 4))).toBeNull();
  });

  it('tolerates a small drift, because `total` is a claim and brands change mid-sweep', () => {
    const near = sweep(
      Array.from({ length: 99 }, (_, i) => String(i)),
      100,
    );
    expect(completenessShortfall('arama', near)).toBeNull();
  });

  it('reports a pass that ended well short — the case that wrote false misuse flags', () => {
    const short = sweep(
      Array.from({ length: 90 }, (_, i) => String(i)),
      100,
    );
    expect(completenessShortfall('marka id', short)).toEqual({
      selector: 'marka id',
      seen: 90,
      claimed: 100,
    });
  });

  it('counts distinct products, not cards — a lossy pass repeats what it already served', () => {
    // 100 cards, 60 products: exactly what unpinned relevance ordering produced before `sst`.
    const repeated = sweep(
      Array.from({ length: 100 }, (_, i) => String(i % 60)),
      100,
    );
    expect(completenessShortfall('marka id', repeated)).toEqual({
      selector: 'marka id',
      seen: 60,
      claimed: 100,
    });
  });

  it('makes no claim when the marketplace made none', () => {
    expect(completenessShortfall('arama', sweep([], null))).toBeNull();
  });
});

describe('mergeSelectorResults', () => {
  it('flags a product found by both selectors', () => {
    const merged = mergeSelectorResults([product('1')], [product('1')]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.viaBrandRef).toBe(true);
    expect(merged[0]!.viaSearchTerm).toBe(true);
  });

  it('flags a product only the search term found', () => {
    // The Halı case: the marketplace does not attribute it to the brand, but its name carries
    // the brand. This is the brand-abuse signal and must survive the merge distinctly.
    const merged = mergeSelectorResults([product('1')], [product('1'), product('99')]);
    const odd = merged.find((m) => m.product.productRef === '99');
    expect(odd!.viaBrandRef).toBe(false);
    expect(odd!.viaSearchTerm).toBe(true);
  });

  it('flags a product only the brand id found', () => {
    const merged = mergeSelectorResults([product('1')], []);
    expect(merged[0]!.viaBrandRef).toBe(true);
    expect(merged[0]!.viaSearchTerm).toBe(false);
  });
});

// Review 2026-11-25 Y2: Trendyol's search is fuzzy. "testmarka" answered 4,911 saws, drills and
// knives — every one of them stored, tracked and queued for a 164-minute seller scrape.
describe('isRelevantToSearchTerm', () => {
  it('keeps a card whose storefront brand is the term, across Turkish case and dotted i', () => {
    expect(isRelevantToSearchTerm(product('1', { brandName: 'FELİCİA', name: 'Kuru Mama' }), 'felicia')).toBe(true);
  });

  it('keeps a card of another brand whose title carries the term — the misuse finding', () => {
    expect(
      isRelevantToSearchTerm(product('1', { brandName: 'Başka', name: 'Whiskas uyumlu mama kabı' }), 'whiskas'),
    ).toBe(true);
  });

  it('drops a card the fuzzy search matched on neither brand nor title', () => {
    expect(
      isRelevantToSearchTerm(product('1', { brandName: 'Bosch', name: 'Bosch Budama Testeresi' }), 'testmarka'),
    ).toBe(false);
  });

  it('ignores spacing and punctuation in the term and the card', () => {
    expect(isRelevantToSearchTerm(product('1', { brandName: 'Pro-Plan', name: 'x' }), 'pro plan')).toBe(true);
  });

  it('keeps a card that states neither brand nor title, rather than guessing it away', () => {
    expect(isRelevantToSearchTerm(product('1', { brandName: null, name: null }), 'whiskas')).toBe(true);
  });
});

describe('the job', () => {
  let db: TestDb;
  let clock: FakeClock;

  async function seedBrand(overrides: Partial<watchedBrandsRepo.WatchedBrandRow> = {}): Promise<string> {
    const groupId = newId();
    await watchedBrandsRepo.createWatchedBrandGroup(db.appDb, {
      id: groupId,
      name: 'Mars',
      note: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const id = newId();
    await watchedBrandsRepo.createWatchedBrand(db.appDb, {
      id,
      groupId,
      marketplaceCode: 'trendyol',
      label: 'Whiskas',
      brandRef: '104703',
      searchTerm: 'whiskas',
      isActive: true,
      lastSweptAt: null,
      lastSweepProductCount: null,
      createdAt: NOW,
      updatedAt: NOW,
      ...overrides,
    });
    return id;
  }

  function ctxFor(source: IBrandCatalogueSource | undefined, payload: Record<string, unknown>): JobContext {
    const progress: JobProgress[] = [];
    return {
      appDb: db.appDb,
      clock,
      adapters: buildAdapterRegistry([]),
      brandCatalogueSources:
        source === undefined ? undefined : buildBrandCatalogueSourceRegistry([[source.code, source]]),
      correlationId: 'test-run',
      payload: JSON.stringify(payload),
      reportProgress: (p) => progress.push(p),
    };
  }

  beforeEach(async () => {
    db = await createSqliteTestDb();
    clock = new FakeClock(NOW);
    await seedMarketplace(db.appDb, 'trendyol');
    // `app_events.job_run_id` is a foreign key, so the events these tests assert on need a real
    // run row to point at — the runner supplies one in production.
    await jobsRepo.startJobRun(db.appDb, {
      id: 'test-run',
      jobName: SWEEP_BRAND_CATALOGUE_JOB,
      startedAt: NOW,
      finishedAt: null,
      state: 'running',
      itemsTotal: 0,
      itemsOk: 0,
      itemsFailed: 0,
      error: null,
      correlationId: 'test-run',
      jobQueueId: null,
    });
  });
  afterEach(() => db.cleanup());

  it.each([['Acana', '105401', 14651], ['Orijen', '106165', 14702]] as const)(
    'keeps the %s storefront selector and excludes unrelated cards when webBrands repeats the internal id',
    async (label, brandRef, brandId) => {
      const id = await seedBrand({ label, brandRef, searchTerm: null });
      const cards = [label.toLocaleUpperCase('tr'), label, label + ' Plus'].map((brand, i) => ({
        id: i + 1, brand, brandId, webBrands: [{ id: brandId, name: brand }], name: 'Mama',
      }));
      const html = `<script>window["__single-search-result__PROPS"] = ${JSON.stringify({ data: { products: cards } })};</script>`;
      const source = new TrendyolBrandCatalogueSource({
        userAgent: 'test',
        fetchFn: async (url) => {
          expect(new URL(url).searchParams.get('wb')).toBe(brandRef);
          return { ok: true, status: 200, url, text: async () => html };
        },
      });
      const result = await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol', maxPagesPerSelector: 1 }));
      expect(result).toMatchObject({ itemsOk: 1, itemsFailed: 0 });
      const rows = await trackedProductsRepo.listTrackedProducts(db.appDb);
      expect(rows.map((r) => r.productRef).sort()).toEqual(['1', '2']);
      expect(rows.every((r) => r.viaBrandRef && r.brandRef === null)).toBe(true);
      expect(await watchedBrandsRepo.getWatchedBrand(db.appDb, id)).toMatchObject({ brandRef, lastSweepProductCount: 2 });
    },
  );

  it.each([
    [product('A', { brandName: 'Orijen Plus', brandRef: null })],
    [product('A', { brandName: 'Orijen', brandRef: '104189' })],
    [product('A', { brandName: null, brandRef: null })],
    [product('A', { brandName: 'Orijen', brandRef: null }), product('B', { brandName: 'Acana', brandRef: null })],
  ])('refuses an unverified brand page without writing any cards (%#)', async (...cards) => {
    await seedBrand({ label: 'Orijen', brandRef: '106165', searchTerm: null });
    const source = fakeSource({ byBrandRef: [cards] });
    const result = await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));
    expect(result.itemsFailed).toBe(1);
    expect(await trackedProductsRepo.listTrackedProducts(db.appDb)).toHaveLength(0);
  });

  it('requests newest first for every page of both Hepsiburada passes and stores each SKU once', async () => {
    const marketplaceCode = 'hepsiburada';
    await seedMarketplace(db.appDb, marketplaceCode);
    const id = await seedBrand({ marketplaceCode, label: 'Orijen', brandRef: 'orijen', searchTerm: 'orijen' });
    const urls: string[] = [];
    const source = new HepsiburadaBrandCatalogueSource({
      userAgent: 'test',
      burst: 6,
      fetchFn: async (input) => {
        const url = new URL(String(input));
        urls.push(url.pathname + url.search);
        const page = Number(url.searchParams.get('sayfa') ?? 1);
        const skus = url.pathname === '/orijen' ? ['A', 'B'] : ['B', 'C'];
        return hbPage('Orijen', [skus[page - 1]!], page, 2, 2);
      },
    });
    const result = await sweepBrandCatalogue(ctxFor(source, { marketplaceCode, watchedBrandId: id }));
    expect(result).toMatchObject({ itemsOk: 1, itemsFailed: 0 });
    expect(urls).toEqual([
      '/orijen?siralama=enyeni',
      '/orijen?sayfa=2&siralama=enyeni',
      '/ara?q=orijen&siralama=enyeni',
      '/ara?q=orijen&sayfa=2&siralama=enyeni',
    ]);
    const rows = await trackedProductsRepo.listTrackedProducts(db.appDb);
    expect(rows.map((row) => row.productRef).sort()).toEqual(['A', 'B', 'C']);
    expect(rows.find((row) => row.productRef === 'B')).toMatchObject({ viaBrandRef: true, viaSearchTerm: true });
    expect((await watchedBrandsRepo.getWatchedBrand(db.appDb, id))?.lastSweepProductCount).toBe(3);
  });

  it('keeps both Hepsiburada selectors independent and avoids false disagreements after a missing brand page', async () => {
    const marketplaceCode = 'hepsiburada';
    await seedMarketplace(db.appDb, marketplaceCode);
    await seedBrand({ marketplaceCode, label: 'Acana', brandRef: 'acana', searchTerm: 'acana' });
    const urls: string[] = [];
    const source = new HepsiburadaBrandCatalogueSource({
      userAgent: 'test', burst: 6, cacheTtlMs: 0,
      fetchFn: async (url) => {
        const { pathname, search } = new URL(String(url));
        urls.push(pathname + search);
        if (urls.length === 1) return hbPage('Acana', ['A'], 1, 1);
        if (pathname === '/acana') return new Response('', { status: 404 });
        return hbPage('Acana', ['A', 'B', ...(urls.length > 2 ? ['C'] : [])], 1, 1);
      },
    });
    for (let run = 0; run < 2; run++) {
      expect(await sweepBrandCatalogue(ctxFor(source, { marketplaceCode }))).toMatchObject({ itemsOk: 1, itemsFailed: 0 });
    }
    const expected = ['/acana?siralama=enyeni', '/ara?q=acana&siralama=enyeni'];
    expect(urls).toEqual([...expected, ...expected]);
    const rows = await trackedProductsRepo.listTrackedProducts(db.appDb);
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ productRef: 'A', viaBrandRef: true, viaSearchTerm: true }),
      expect.objectContaining({ productRef: 'B', viaBrandRef: false, viaSearchTerm: true }),
      expect.objectContaining({ productRef: 'C', viaBrandRef: false, viaSearchTerm: false }),
    ]));
    expect((await eventsRepo.listRecentEvents(db.appDb, 10)).some((e) => e.code === 'BrandSweepIncomplete')).toBe(true);
  });

  it.each([1, 2])('handles Orijen search 404 on page %i without losing verified pages', async (missingPage) => {
    const marketplaceCode = 'hepsiburada';
    await seedMarketplace(db.appDb, marketplaceCode);
    const id = await seedBrand({ marketplaceCode, label: 'Orijen', brandRef: null, searchTerm: 'orijen' });
    const source = new HepsiburadaBrandCatalogueSource({
      userAgent: 'test',
      fetchFn: async (url) => {
        const page = Number(new URL(String(url)).searchParams.get('sayfa') ?? 1);
        return page === missingPage ? new Response('', { status: 404 }) : hbPage('Orijen', ['SKU'], 1, 3, 3);
      },
    });
    const result = await sweepBrandCatalogue(ctxFor(source, { marketplaceCode }));
    const firstFailed = missingPage === 1;
    expect(result.itemsFailed).toBe(firstFailed ? 1 : 0);
    expect(await trackedProductsRepo.listTrackedProducts(db.appDb)).toHaveLength(firstFailed ? 0 : 1);
    expect((await watchedBrandsRepo.getWatchedBrand(db.appDb, id))?.lastSweepProductCount).toBe(firstFailed ? null : 1);
    const events = await eventsRepo.listRecentEvents(db.appDb, 10);
    expect(events.map((e) => e.code)).toContain(firstFailed ? 'BrandSweepFailed' : 'BrandSweepIncomplete');
  });

  it('writes the union of both selectors as tracked products', async () => {
    await seedBrand();
    const source = fakeSource({
      byBrandRef: [[product('1'), product('2')]],
      bySearchTerm: [[product('2'), product('99', { categoryName: 'Halı', categoryRef: '1852' })]],
    });
    const result = await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));

    expect(result).toMatchObject({ itemsTotal: 1, itemsOk: 1, itemsFailed: 0 });
    const rows = await trackedProductsRepo.listTrackedProducts(db.appDb);
    expect(rows.map((r) => r.productRef).sort()).toEqual(['1', '2', '99']);
  });

  it('stores only the search results that carry the term, and records how many it dropped', async () => {
    await seedBrand({ brandRef: null, searchTerm: 'testmarka', label: 'Test Marka' });
    const source = fakeSource({
      bySearchTerm: [
        [
          product('1', { brandName: 'TestMarka', name: 'Kedi maması' }),
          product('2', { brandName: 'Bosch', name: 'Bosch Testere' }),
          product('3', { brandName: 'Makita', name: 'Matkap ucu' }),
        ],
      ],
    });
    await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));

    const rows = await trackedProductsRepo.listTrackedProducts(db.appDb);
    expect(rows.map((r) => r.productRef)).toEqual(['1']);
    const events = await eventsRepo.listEventsFiltered(db.appDb, { minLevel: 'debug' }, 100);
    const skipped = events.find((e) => e.code === 'BrandSweepIrrelevantSkipped');
    expect(skipped?.message).toContain('2');
  });

  it('stops paging the search term at a page with nothing relevant on it', async () => {
    await seedBrand({ brandRef: null, searchTerm: 'testmarka', label: 'Test Marka' });
    const source = fakeSource({
      bySearchTerm: [
        [product('1', { brandName: 'TestMarka' })],
        [product('2', { brandName: 'Bosch', name: 'Testere' })],
        [product('3', { brandName: 'TestMarka' })],
      ],
    });
    await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));

    expect(source.calls.map((c) => c.pageIndex)).toEqual([1, 2]);
  });

  it('records which selector found each product', async () => {
    await seedBrand();
    const source = fakeSource({
      byBrandRef: [[product('1')]],
      bySearchTerm: [[product('1'), product('99', { brandName: 'Başka', name: 'Whiskas uyumlu kap' })]],
    });
    await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));

    const rows = await trackedProductsRepo.listTrackedProducts(db.appDb);
    const both = rows.find((r) => r.productRef === '1')!;
    const searchOnly = rows.find((r) => r.productRef === '99')!;
    expect([both.viaBrandRef, both.viaSearchTerm]).toEqual([true, true]);
    expect([searchOnly.viaBrandRef, searchOnly.viaSearchTerm]).toEqual([false, true]);
  });

  it('stores the catalogue metadata the sweep already paid for', async () => {
    await seedBrand();
    const source = fakeSource({ byBrandRef: [[product('1', { ratingCount: 219, ratingAverage: 4.68 })]] });
    await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));

    const row = (await trackedProductsRepo.listTrackedProducts(db.appDb))[0]!;
    expect(row.categoryRef).toBe('1030');
    expect(row.categoryName).toBe('Kedi Kuru Maması');
    expect(row.ratingCount).toBe(219);
    expect(row.lastSweptAt).toBe(NOW);
    expect(row.watchedBrandId).not.toBeNull();
  });

  it('keeps an unrated product as 0, distinct from an unreadable one as null', async () => {
    await seedBrand();
    const source = fakeSource({
      byBrandRef: [[product('1', { ratingCount: 0 }), product('2', { ratingCount: null })]],
    });
    await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));

    const rows = await trackedProductsRepo.listTrackedProducts(db.appDb);
    expect(rows.find((r) => r.productRef === '1')!.ratingCount).toBe(0);
    expect(rows.find((r) => r.productRef === '2')!.ratingCount).toBeNull();
  });

  it('records the sweep on the brand only after the products are written', async () => {
    const brandId = await seedBrand();
    const source = fakeSource({ byBrandRef: [[product('1'), product('2')]] });
    await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));

    const brand = await watchedBrandsRepo.getWatchedBrand(db.appDb, brandId);
    expect(brand!.lastSweptAt).toBe(NOW);
    expect(brand!.lastSweepProductCount).toBe(2);
  });

  it('re-sweeping refreshes marketplace data but keeps operator-owned fields', async () => {
    const brandId = await seedBrand();
    await sweepBrandCatalogue(
      ctxFor(fakeSource({ byBrandRef: [[product('1', { name: 'İlk ad' })]] }), {
        marketplaceCode: 'trendyol',
      }),
    );
    const first = (await trackedProductsRepo.listTrackedProducts(db.appDb))[0]!;

    clock.advance(60_000);
    await sweepBrandCatalogue(
      ctxFor(fakeSource({ byBrandRef: [[product('1', { name: 'Yeni ad', ratingCount: 400 })]] }), {
        marketplaceCode: 'trendyol',
      }),
    );
    const second = (await trackedProductsRepo.listTrackedProducts(db.appDb))[0]!;

    // Sweep-owned: refreshed.
    expect(second.ratingCount).toBe(400);
    expect(second.lastSweptAt).toBe(NOW + 60_000);
    // Operator-owned: untouched, so a rename or a deactivation survives the nightly sweep.
    expect(second.label).toBe(first.label);
    expect(second.addedAt).toBe(first.addedAt);
    expect(second.id).toBe(first.id);
    void brandId;
  });

  it('starts a rating series on a product’s first sweep', async () => {
    await seedBrand();
    await sweepBrandCatalogue(
      ctxFor(fakeSource({ byBrandRef: [[product('1', { ratingCount: 219 })]] }), {
        marketplaceCode: 'trendyol',
      }),
    );
    const row = (await trackedProductsRepo.listTrackedProducts(db.appDb))[0]!;
    const series = await trackedProductsRepo.trackedProductMetricsSince(db.appDb, row.id, 0);
    expect(series).toHaveLength(1);
    expect(series[0]!.ratingCount).toBe(219);
  });

  it('writes no history row when the rating did not move', async () => {
    // The whole reason the history is change-detected: a daily sweep over two brands is ~5,750
    // products, and a row each would be millions a year saying "unchanged".
    await seedBrand();
    const sweep = () =>
      sweepBrandCatalogue(
        ctxFor(fakeSource({ byBrandRef: [[product('1', { ratingCount: 219 })]] }), {
          marketplaceCode: 'trendyol',
        }),
      );
    await sweep();
    clock.advance(24 * 60 * 60_000);
    await sweep();
    clock.advance(24 * 60 * 60_000);
    await sweep();

    const row = (await trackedProductsRepo.listTrackedProducts(db.appDb))[0]!;
    expect(await trackedProductsRepo.trackedProductMetricsSince(db.appDb, row.id, 0)).toHaveLength(1);
  });

  it('appends a history row when the rating moves', async () => {
    await seedBrand();
    await sweepBrandCatalogue(
      ctxFor(fakeSource({ byBrandRef: [[product('1', { ratingCount: 219 })]] }), {
        marketplaceCode: 'trendyol',
      }),
    );
    clock.advance(24 * 60 * 60_000);
    await sweepBrandCatalogue(
      ctxFor(fakeSource({ byBrandRef: [[product('1', { ratingCount: 231 })]] }), {
        marketplaceCode: 'trendyol',
      }),
    );

    const row = (await trackedProductsRepo.listTrackedProducts(db.appDb))[0]!;
    const series = await trackedProductsRepo.trackedProductMetricsSince(db.appDb, row.id, 0);
    expect(series.map((m) => m.ratingCount)).toEqual([219, 231]);
  });

  it('never records an unreadable rating as an event in the series', async () => {
    // A null is our failure to parse the page, not something that happened to the product.
    // Writing it would put a fake dip in every series it touched.
    await seedBrand();
    await sweepBrandCatalogue(
      ctxFor(fakeSource({ byBrandRef: [[product('1', { ratingCount: 219 })]] }), {
        marketplaceCode: 'trendyol',
      }),
    );
    clock.advance(24 * 60 * 60_000);
    await sweepBrandCatalogue(
      ctxFor(fakeSource({ byBrandRef: [[product('1', { ratingCount: null })]] }), {
        marketplaceCode: 'trendyol',
      }),
    );

    const row = (await trackedProductsRepo.listTrackedProducts(db.appDb))[0]!;
    const series = await trackedProductsRepo.trackedProductMetricsSince(db.appDb, row.id, 0);
    expect(series.map((m) => m.ratingCount)).toEqual([219]);
  });

  it('records a genuine zero, which is what the dead-product suggestion acts on', async () => {
    await seedBrand();
    await sweepBrandCatalogue(
      ctxFor(fakeSource({ byBrandRef: [[product('1', { ratingCount: 0 })]] }), {
        marketplaceCode: 'trendyol',
      }),
    );
    const row = (await trackedProductsRepo.listTrackedProducts(db.appDb))[0]!;
    const series = await trackedProductsRepo.trackedProductMetricsSince(db.appDb, row.id, 0);
    expect(series.map((m) => m.ratingCount)).toEqual([0]);
  });

  /**
   * The second half of the brand screen's "Şimdi tara" (doc 07 §7.3). Chained here rather than
   * queued beside the sweep by the API, because the scheduler claims several jobs per tick and
   * does not order them — a seller scrape that won that race would read the brand as it was
   * before the sweep wrote its products.
   */
  describe('scrapeSellersAfter', () => {
    it('queues a whole-brand seller scrape per swept brand, watermarked at the sweep', async () => {
      const brandId = await seedBrand();
      const source = fakeSource({ byBrandRef: [[product('1')]] });

      await sweepBrandCatalogue(
        ctxFor(source, { marketplaceCode: 'trendyol', watchedBrandId: brandId, scrapeSellersAfter: true }),
      );

      const queued = (await jobsRepo.listActiveJobs(db.appDb)).filter(
        (j) => j.jobName === 'ScrapeBrandSellers',
      );
      expect(queued).toHaveLength(1);
      expect(JSON.parse(queued[0]!.payload)).toEqual({
        marketplaceCode: 'trendyol',
        watchedBrandId: brandId,
        notScrapedSinceMs: NOW,
      });
    });

    it('queues nothing without the flag — the cadence sweep must not become a crawl', async () => {
      await seedBrand();
      const source = fakeSource({ byBrandRef: [[product('1')]] });

      await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));

      const queued = (await jobsRepo.listActiveJobs(db.appDb)).filter(
        (j) => j.jobName === 'ScrapeBrandSellers',
      );
      expect(queued).toHaveLength(0);
    });

    it('queues one per brand at a time', async () => {
      const brandId = await seedBrand();
      const source = fakeSource({ byBrandRef: [[product('1')]] });
      const payload = { marketplaceCode: 'trendyol', watchedBrandId: brandId, scrapeSellersAfter: true };

      await sweepBrandCatalogue(ctxFor(source, payload));
      await sweepBrandCatalogue(ctxFor(fakeSource({ byBrandRef: [[product('1')]] }), payload));

      const queued = (await jobsRepo.listActiveJobs(db.appDb)).filter(
        (j) => j.jobName === 'ScrapeBrandSellers',
      );
      expect(queued).toHaveLength(1);
    });
  });

  it('sweeps only the requested brand when one is named', async () => {
    const brandId = await seedBrand();
    const other = await watchedBrandsRepo.listWatchedBrands(db.appDb);
    const groupId = other[0]!.groupId;
    await watchedBrandsRepo.createWatchedBrand(db.appDb, {
      id: newId(),
      groupId,
      marketplaceCode: 'trendyol',
      label: 'Royal Canin',
      brandRef: '103046',
      searchTerm: null,
      isActive: true,
      lastSweptAt: null,
      lastSweepProductCount: null,
      createdAt: NOW,
      updatedAt: NOW,
    });

    const source = fakeSource({ byBrandRef: [[product('1')]], bySearchTerm: [[product('1')]] });
    const result = await sweepBrandCatalogue(
      ctxFor(source, { marketplaceCode: 'trendyol', watchedBrandId: brandId }),
    );
    expect(result.itemsTotal).toBe(1);
    expect(source.calls.every((c) => c.query.brandRef !== '103046')).toBe(true);
  });

  it('skips an inactive brand', async () => {
    await seedBrand({ isActive: false });
    const source = fakeSource({ byBrandRef: [[product('1')]] });
    const result = await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));
    expect(result.itemsTotal).toBe(0);
    expect(source.calls).toHaveLength(0);
  });

  it('counts a failed brand and records it, without failing the run', async () => {
    await seedBrand();
    const source = fakeSource({
      failOn: () => new BrandCatalogueError('blocked', 'fetchFailed', undefined, 403),
    });
    const result = await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));

    // No `error` on the result: one brand's bad page must not make the queue retry every
    // other brand's sweep along with it.
    expect(result).toMatchObject({ itemsTotal: 1, itemsOk: 0, itemsFailed: 1 });
    expect(result.error).toBeUndefined();
    const events = await eventsRepo.listRecentEvents(db.appDb, 10);
    expect(events.some((e) => e.code === 'BrandSweepFailed')).toBe(true);
  });

  it('does not record a sweep result for a brand that failed', async () => {
    const brandId = await seedBrand();
    const source = fakeSource({ failOn: () => new BrandCatalogueError('down', 'fetchFailed') });
    await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));

    // "Swept 3 hours ago, 1,847 products" must stay true until a newer sweep actually
    // replaces it — a partial failure must not report a catalogue that shrank to nothing.
    const brand = await watchedBrandsRepo.getWatchedBrand(db.appDb, brandId);
    expect(brand!.lastSweptAt).toBeNull();
    expect(brand!.lastSweepProductCount).toBeNull();
  });

  it('refuses a brand id that answers with another brand’s catalogue, writing nothing', async () => {
    // The 2026-09-26 production case: Orijen entered as 106105 instead of 106165, and Trendyol
    // answered with Under Armour rather than an error.
    const brandId = await seedBrand({ label: 'Orijen', brandRef: '106105', searchTerm: 'orijen' });
    const underArmour = { brandName: 'Under Armour', brandRef: '104189' };
    const orijen = { brandName: 'Orijen', brandRef: '106165' };
    const source = fakeSource({
      byBrandRef: [
        [product('1', underArmour), product('2', underArmour)],
        [product('3', underArmour)],
      ],
      bySearchTerm: [[product('10', orijen), product('11', orijen)]],
    });
    const result = await sweepBrandCatalogue(ctxFor(source, { marketplaceCode: 'trendyol' }));

    expect(result).toMatchObject({ itemsTotal: 1, itemsOk: 0, itemsFailed: 1 });
    expect(await trackedProductsRepo.listTrackedProducts(db.appDb)).toHaveLength(0);
    // Stopped on the first page, plus one search page for the suggestion.
    expect(source.calls.filter((c) => c.query.brandRef !== null)).toHaveLength(1);
    expect(source.calls.filter((c) => c.query.searchTerm !== null)).toHaveLength(1);
    const brand = await watchedBrandsRepo.getWatchedBrand(db.appDb, brandId);
    expect(brand!.lastSweptAt).toBeNull();
    const events = await eventsRepo.listRecentEvents(db.appDb, 10);
    const event = events.find((e) => e.code === 'BrandRefMismatch');
    expect(event?.message).toContain('Under Armour · 104189');
    expect(event?.message).toContain('Orijen · 106165');
  });

  it('records a truncated sweep as an event', async () => {
    await seedBrand({ searchTerm: null });
    const endless = fakeSource({ byBrandRef: Array.from({ length: 20 }, (_, i) => [product(String(i))]) });
    await sweepBrandCatalogue(ctxFor(endless, { marketplaceCode: 'trendyol', maxPagesPerSelector: 3 }));
    const events = await eventsRepo.listRecentEvents(db.appDb, 10);
    expect(events.some((e) => e.code === 'BrandSweepTruncated')).toBe(true);
  });
});

describe('isolation from the pricing path', () => {
  let db: TestDb;

  beforeEach(async () => {
    db = await createSqliteTestDb();
    await seedMarketplace(db.appDb, 'trendyol');
  });
  afterEach(() => db.cleanup());

  it('a marketplace with no catalogue source is a supported configuration, not a failure', async () => {
    const result = await sweepBrandCatalogue({
      appDb: db.appDb,
      clock: new FakeClock(NOW),
      adapters: buildAdapterRegistry([]),
      brandCatalogueSources: undefined,
      correlationId: 'test-run',
      payload: JSON.stringify({ marketplaceCode: 'trendyol' }),
      reportProgress: () => {},
    });
    expect(result).toEqual({ itemsTotal: 0, itemsOk: 0, itemsFailed: 0 });
  });

  it('ships disabled, like every other scraper', async () => {
    const { JOB_CATALOG } = await import('../job-catalog.js');
    const entry = JOB_CATALOG.find((e) => e.jobName === SWEEP_BRAND_CATALOGUE_JOB);
    expect(entry).toBeDefined();
    expect(entry!.defaultEnabled).toBe(false);
  });
});
