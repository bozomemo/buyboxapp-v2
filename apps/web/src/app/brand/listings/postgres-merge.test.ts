// @vitest-environment node
import { POST as changeCards } from '@/app/api/brand-reports/buybox/route';
import { POST as mailOnce } from '@/app/api/brand-reports/buybox/send/route';
import JSZip from 'jszip';
import { dailyReports, sendDailyReport, reportKey, reportMail } from '@buybox/jobs';
import { expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  notificationDeliveriesRepo,
  createDb,
  runMigrations,
  configRepo,
  competitorSellersRepo,
  brandProductsRepo,
  brandReportsRepo,
  trackedProductsRepo,
  newId,
  sellerIdentitiesRepo,
  watchedBrandsRepo,
} from '@buybox/db';
import { recent, turkeyDate } from '@/components/brand-date/dates';
import { GET as overview } from '@/app/api/brand-reports/overview/route';
import { GET as sellerPeriod } from '@/app/api/brand-reports/seller-period/route';
import { GET as trackedOptions } from '@/app/api/tracked-products/sellers/route';
import { GET as trackedCategories } from '@/app/api/tracked-products/categories/route';
import { GET as trackedList } from '@/app/api/tracked-products/route';
import { routeContext, signIn, withCookie } from '@/lib/server/auth/test-auth';
import { GET as sellerReport, POST as pair } from '@/app/api/brand-reports/sellers/route';
import { GET as sellerDetail } from '@/app/api/competitors/sellers/[marketplace]/[ref]/route';
import { GET as trackedDetail } from '@/app/api/tracked-products/[id]/route';
import { queryListings } from './query-listings';
import { comparator, exportRows, defaults } from './columns';
import { productRow } from './listings-data';
import { matches, readFilters } from './column-values';
import {
  queueNewSellerIdentities,
  returningSellers,
} from '../../../../../../packages/jobs/dist/pipeline/discover-seller-identities.js';

const mailSpy = vi.hoisted(() => vi.fn(async (_mail: { attachments: { content: Buffer }[] }) => undefined));
vi.mock('@buybox/adapters', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@buybox/adapters')>()),
  createSmtpTransport: async () => ({ sendMail: mailSpy }),
}));
const url = process.env.BRAND_DISPOSABLE_PG;
it.skipIf(!url)(
  'keeps linked cards in the brand period, returns unit PSF and checks each first tracked seller once',
  async () => {
    if (!url || new URL(url).hostname !== '127.0.0.1' || new URL(url).pathname !== '/brand_grid_qa')
      throw Error('Disposable local test database required');
    const db = createDb(url);
    if (db.dialect !== 'postgres') throw Error('Postgres expected');
    const env = { ...process.env };
    try {
      const precheck = await db.db.execute(
        sql`select count(*)::int as n from pg_tables where schemaname='public'`,
      );
      expect(precheck.rows[0]?.n).toBe(0);
      await runMigrations(db);
      process.env.DATABASE_URL = url;
      process.env.SECRET_STORE_KEY = 'test-key';
      const cookie = await signIn(db);
      const request = (path: string, body?: unknown) =>
        withCookie(
          new Request(
            'http://localhost' + path,
            body
              ? {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(body),
                }
              : {},
          ),
          cookie,
        );
      const now = Date.now() - 10000;
      await watchedBrandsRepo.createWatchedBrandGroup(db, {
        id: 'group',
        name: 'Acana',
        note: null,
        createdAt: now,
        updatedAt: now,
      });
      const brand = {
        id: 'acana-ty',
        groupId: 'group',
        marketplaceCode: 'trendyol',
        label: 'Acana',
        brandRef: 'acana',
        searchTerm: null,
        isActive: true,
        isOwnBrand: true,
        lastSweptAt: null,
        lastSweepProductCount: null,
        createdAt: now,
        updatedAt: now,
      };
      await brandProductsRepo.insertBrandProduct(db, {
        id: 'stock',
        name: 'Örnek kedi maması',
        referencePrice: 10000n,
        minPrice: null,
        maxPrice: null,
        barcode: '01234',
        referencePriceSource: null,
        unitPrice: null,
        desi: null,
        source: 'manual',
        createdAt: now,
        updatedAt: now,
      });
      for (const market of ['trendyol', 'hepsiburada'] as const) {
        const ty = market === 'trendyol',
          ref = ty ? 't1' : 'h1';
        await configRepo.upsertMarketplace(db, {
          code: market,
          displayName: market,
          enabled: true,
          merchantRef: null,
          createdAt: now,
          updatedAt: now,
        });
        if (ty) await watchedBrandsRepo.createWatchedBrand(db, brand);
        const account = {
          id: newId(),
          marketplaceCode: market,
          sellerRef: ref,
          sellerName: 'PETNOSSA',
          seenAt: now,
        };
        // HB already exists as a competitor before its first tracked offer.
        if (!ty) await competitorSellersRepo.recordSeenSellers(db, [{ ...account, seenAt: now - 60000 }]);
        await trackedProductsRepo.addTrackedProduct(db, {
          id: market,
          marketplaceCode: market,
          productRef: ref,
          productUrl: 'https://example.invalid/' + ref,
          label: 'Mama',
          categoryName: 'Mama',
          categoryRef: 'food',
          isActive: true,
          addedAt: now,
          watchedBrandId: ty ? brand.id : null,
        });
        expect(
          (
            await brandProductsRepo.linkCard(db, {
              id: 'link-' + ref,
              brandProductId: 'stock',
              trackedProductId: market,
              unitMultiplier: 1,
              isPrimary: true,
              linkSource: 'manual',
              linkedAt: now,
            })
          ).ok,
        ).toBe(true);
        for (const [i, price] of (ty ? [7000n, 8000n, 12000n] : [6500n, 7500n, 10500n]).entries()) {
          const observedAt = now + i * 1000;
          await trackedProductsRepo.recordTrackedProductLook(db, {
            trackedProductId: market,
            observedAt,
            offersHash: market + i,
            rows: [
              {
                id: newId(),
                trackedProductId: market,
                observedAt,
                status: 'ok',
                rank: 1,
                sellerName: 'PETNOSSA',
                sellerRef: ref,
                price,
                finalPrice: null,
                offeredStock: ty ? null : 8,
              },
            ],
          });
        }
        const report = await dailyReports(db, [market], turkeyDate(now), turkeyDate(now + 10000));
        expect(report[0]?.card.psf).toBe(100);
        expect(report.flatMap((d) => d.moves)[0]?.name).toBe('PETNOSSA');
        const seen = [ty ? account : { ...account, id: newId() }];
        await competitorSellersRepo.recordSeenSellers(db, seen);
        // Replaying only a later scan on an old database must not start a backfill.
        const receipt = 'brand.identity.checked.' + account.id;
        await queueNewSellerIdentities(db, seen, now + 2000);
        expect(await configRepo.getAppSetting(db, receipt)).toBeUndefined();
        await Promise.all([
          queueNewSellerIdentities(db, [...seen, ...seen], now),
          queueNewSellerIdentities(db, seen, now),
        ]);
        expect(await configRepo.getAppSetting(db, receipt)).toMatchObject({ value: 'true' });
        expect(
          (
            await db.db.execute(sql`SELECT count(*)::int AS n FROM job_queue
          WHERE job_name='ResolveSellerIdentity' AND payload::jsonb->>'marketplaceCode'=${market}
          AND payload::jsonb->>'sellerRef'=${ref}`)
          ).rows[0]?.n,
        ).toBe(1);
        const again = [{ ...seen[0]!, id: newId() }];
        await competitorSellersRepo.recordSeenSellers(db, again);
        await queueNewSellerIdentities(db, again, now);
        await sellerIdentitiesRepo.upsertSellerIdentity(db, {
          id: newId(),
          competitorSellerId: account.id,
          officialName: 'Örnek Ltd.',
          taxNumber: '1234567890',
          taxOffice: null,
          registeredEmailAddress: null,
          address: null,
          cityName: null,
          countryName: null,
          listings: [],
          sourceUrl: 'https://example.invalid',
          parserVersion: 'test',
          resolvedAt: now,
        });
      }
      expect(
        (
          await db.db.execute(
            sql`SELECT count(*)::int as n FROM job_queue WHERE job_name='ResolveSellerIdentity'`,
          )
        ).rows[0]?.n,
      ).toBe(2);
      const list = await trackedList(request('/api/tracked-products'), routeContext());
      expect(list.status).toBe(200);
      expect((await list.json()).products).toEqual([
        expect.objectContaining({ brandProduct: expect.objectContaining({ unitPsf: '10000' }) }),
        expect.objectContaining({ brandProduct: expect.objectContaining({ unitPsf: '10000' }) }),
      ]);
      const range = new URLSearchParams(recent(3)).toString();
      const panel = async (filter: string) => {
        const res = await overview(request('/api/brand-reports/overview?' + range + filter), routeContext());
        expect(res.status).toBe(200);
        return res.json();
      };
      const hb = '&market=hepsiburada&brand=Acana';
      const report = await panel(hb);
      expect(report.cards).toEqual([
        expect.objectContaining({ id: 'hepsiburada', brand: 'Acana', price: '10500' }),
      ]);
      expect(report.cohorts.active).toEqual([
        [expect.objectContaining({ ref: 'h1', market: 'hepsiburada' })],
      ]);
      expect(report.cuts).toEqual([expect.objectContaining({ product: 'hepsiburada', ref: 'h1' })]);
      const counts = await sellerPeriod(
        request('/api/brand-reports/seller-period?' + range + hb),
        routeContext(),
      );
      expect(await counts.json()).toMatchObject({ active: 1 });
      const both = await panel('&brand=Acana');
      expect(both.cards).toHaveLength(2);
      expect(both.cohorts.active).toHaveLength(1);
      expect((await panel('&brand=Unknown')).cards).toHaveLength(0);
      expect((await trackedProductsRepo.getTrackedProduct(db, 'hepsiburada'))?.watchedBrandId).toBeNull();
      const products = await brandProductsRepo.queryBrandProducts(db, { offset: 0, limit: 30 });
      expect(products.total).toBe(1);
      const result = await productRow(products.rows[0]!, now + 1000, now + 2000);
      expect(result.category).toBe('Mama');
      expect(result.image).toBeUndefined();
      expect(result.lanes.map((l) => l.market)).toEqual(['Hepsiburada', 'Trendyol']);
      expect(result.lanes.map((l) => l.detail?.buyboxPrice)).toEqual(['10500', '12000']);
      expect(result.lanes[1]?.deviation).toBeCloseTo(0.2);
      expect(result.lanes[0]?.deviation).toBeCloseTo(1 / 6);
      expect(matches(result, readFilters(JSON.stringify({ name: ' ORNEK ', price: 'trendyol' })))).toBe(true);
      const history = await productRow(products.rows[0]!, now + 1000, now + 1000);
      expect(history.lanes[1]?.deviation).toBeCloseTo(0.5);
      const response = await sellerReport(request('/api/brand-reports/sellers'), routeContext());
      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload.sellers).toHaveLength(2);
      expect(payload.sellers[0].autoKey).toBeTruthy();
      expect(payload.sellers[0].autoKey).toBe(payload.sellers[1].autoKey);
      // PETNOSSA is automatically matched. No manual group has been created yet.
      const lookup = async (qs: string) => {
        const res = await trackedList(request('/api/tracked-products?' + qs), routeContext());
        expect(res.status).toBe(200);
        return res.json();
      };
      const brandFilter = 'watchedBrandId=acana-ty';
      expect(await lookup(brandFilter + '&limit=1')).toMatchObject({ total: 2 });
      const hbList = await lookup(brandFilter + '&marketplaceCode=hepsiburada');
      expect(hbList.products).toMatchObject([
        { id: 'hepsiburada', watchedBrandId: null, brandName: 'Acana' },
      ]);
      const exportResult = await trackedList(
        request('/api/tracked-products?' + brandFilter + '&format=csv'),
        routeContext(),
      );
      expect((await exportResult.text()).trim().split('\n')).toHaveLength(3);
      const scopedReport = async (scope: string) => {
        const res = await sellerReport(
          request('/api/brand-reports/sellers?marketplaceCode=hepsiburada&' + scope),
          routeContext(),
        );
        expect(res.status).toBe(200);
        return res.json();
      };
      for (const scope of [brandFilter, 'groupId=group']) {
        const filtered = await scopedReport(scope);
        expect(filtered.sellers).toMatchObject([
          {
            sellerRef: 'h1',
            sellerName: 'PETNOSSA',
            productCount: 1,
            buyboxCount: 3,
            verdict: null,
          },
        ]);
        expect(filtered.sellers[0].avgDeviationPct).toBeCloseTo(-55 / 3);
        expect(filtered.buybox.totalLooks).toBe(3);
      }
      expect((await scopedReport('groupId=absent')).sellers).toEqual([]);
      const options = await trackedOptions(
        request('/api/tracked-products/sellers?' + brandFilter),
        routeContext(),
      );
      expect((await options.json()).sellers).toHaveLength(2);
      const categories = await trackedCategories(
        request('/api/tracked-products/categories?' + brandFilter),
        routeContext(),
      );
      expect((await categories.json()).categories).toMatchObject([{ ref: 'food', productCount: 2 }]);
      // Job scopes remain explicit even when the screen recognises the linked card.
      expect(
        (
          await trackedProductsRepo.queryTrackedProducts(db, {
            watchedBrandId: brand.id,
            limit: 30,
            offset: 0,
          })
        ).total,
      ).toBe(1);
      for (const [marketplace, ref] of [
        ['trendyol', 't1'],
        ['hepsiburada', 'h1'],
      ] as const) {
        const detail = await sellerDetail(
          request('/api/competitors/sellers/' + marketplace + '/' + ref + '?' + brandFilter),
          routeContext({ marketplace, ref }),
        );
        const body = await detail.json();
        expect(body.group).toBeNull();
        expect(body.automaticStores).toHaveLength(2);
        expect(body.trackedProducts).toHaveLength(2);
        expect(body.trackedProducts).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ marketplaceCode: 'trendyol', sellerMean: '9000' }),
            expect.objectContaining({ marketplaceCode: 'hepsiburada', sellerMean: '8167' }),
          ]),
        );
      }
      const auto = await trackedDetail(
        request('/api/tracked-products/trendyol'),
        routeContext({ id: 'trendyol' }),
      );
      expect((await auto.json()).sellers[0].current).toMatchObject({
        offeredStock: 8,
        stockFromHepsiburada: true,
      });
      const bounded = await trackedDetail(
        request('/api/tracked-products/trendyol?view=price-history&' + range),
        routeContext({ id: 'trendyol' }),
      );
      expect((await bounded.json()).sellers[0].current).toMatchObject({
        offeredStock: null,
        stockFromHepsiburada: false,
      });
      const match = async (action: string) =>
        pair(request('/api/brand-reports/sellers', { action, ty: 't1', hb: 'h1' }), routeContext());
      expect((await scopedReport(brandFilter)).sellers[0].matchKind).toBe('tax');
      expect((await match('unlink')).status).toBe(200);
      expect((await scopedReport(brandFilter)).sellers[0].matchKind).toBeNull();
      expect((await match('link')).status).toBe(200);
      expect((await scopedReport(brandFilter)).sellers[0].matchKind).toBe('manual');
      const seller = await sellerDetail(
        request('/api/competitors/sellers/trendyol/t1'),
        routeContext({ marketplace: 'trendyol', ref: 't1' }),
      );
      expect(seller.status).toBe(200);
      const card = await trackedDetail(
        request('/api/tracked-products/trendyol'),
        routeContext({ id: 'trendyol' }),
      );
      expect(card.status).toBe(200);
      expect((await card.json()).sellers[0].current).toMatchObject({
        offeredStock: 8,
        stockFromHepsiburada: true,
      });
      expect((await match('unlink')).status).toBe(200);
      expect((await competitorSellersRepo.getCompetitorSeller(db, 'trendyol', 't1'))?.groupId).toBeNull();

      // Never override a direct assignment or infer a brand from conflicting linked cards.
      await watchedBrandsRepo.createWatchedBrand(db, {
        ...brand,
        id: 'other-hb',
        marketplaceCode: 'hepsiburada',
        label: 'Other',
        brandRef: 'other',
      });
      await db.db.execute(
        sql`UPDATE tracked_products SET watched_brand_id='other-hb' WHERE id='hepsiburada'`,
      );
      expect((await panel(hb)).cards).toHaveLength(0);
      expect((await panel('&brand=Other')).cards).toHaveLength(1);
      expect((await lookup(brandFilter)).total).toBe(1);
      expect((await scopedReport(brandFilter)).sellers).toHaveLength(0);
      await trackedProductsRepo.addTrackedProduct(db, {
        id: 'ambiguous',
        marketplaceCode: 'hepsiburada',
        productRef: 'h2',
        productUrl: 'https://example.invalid/h2',
        label: 'Mama',
        isActive: true,
        addedAt: now,
      });
      expect(
        (
          await brandProductsRepo.linkCard(db, {
            id: 'link-h2',
            brandProductId: 'stock',
            trackedProductId: 'ambiguous',
            unitMultiplier: 2,
            isPrimary: false,
            linkSource: 'manual',
            linkedAt: now,
          })
        ).ok,
      ).toBe(true);
      expect((await panel('&market=hepsiburada')).cards).toContainEqual(
        expect.objectContaining({ id: 'ambiguous', brand: 'Markasız' }),
      );
      expect((await panel(hb)).cards).toHaveLength(0);
      expect((await lookup(brandFilter)).total).toBe(1);
      expect((await lookup('watchedBrandId=other-hb')).total).toBe(1);
      // A competitor's brand alone must never be inferred as our own.
      await db.db.execute(sql`UPDATE watched_brands SET is_own_brand=false WHERE id='other-hb'`);
      await db.db.execute(sql`UPDATE tracked_products SET watched_brand_id=NULL WHERE id='trendyol'`);
      const unbranded = await panel('');
      expect(unbranded.cards).toHaveLength(2);
      expect((await lookup('watchedBrandId=other-hb')).total).toBe(1);
      expect(unbranded.cards).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'ambiguous', brand: 'Markasız' }),
          expect.objectContaining({ id: 'trendyol', brand: 'Markasız' }),
        ]),
      );

      // A separate brand exercises both scope and historical boundaries. The
      // background audit is never run, so all period findings must come from these offers.
      const day = 86400000;
      const past = now - 5 * day;
      await watchedBrandsRepo.createWatchedBrand(db, {
        ...brand,
        id: 'felicia',
        label: 'Felicia',
        brandRef: 'felicia',
      });
      await brandProductsRepo.insertBrandProduct(db, {
        id: 'food',
        name: 'Kedi maması',
        referencePrice: 10000n,
        minPrice: null,
        maxPrice: null,
        barcode: 'F-100',
        referencePriceSource: null,
        unitPrice: null,
        desi: null,
        source: 'manual',
        createdAt: past - day,
        updatedAt: past - day,
      });
      for (const id of ['linked', 'star', 'catalogue', 'paused']) {
        await trackedProductsRepo.addTrackedProduct(db, {
          id,
          marketplaceCode: 'trendyol',
          productRef: 'test-' + id,
          productUrl: 'https://example.invalid/' + id,
          label: id === 'star' ? 'Felicia Tavuklu 2 kg' : id,
          brandName: 'Felicia',
          watchedBrandId: 'felicia',
          viaSearchTerm: id === 'catalogue',
          viaBrandRef: id !== 'catalogue',
          isActive: id !== 'paused',
          addedAt: past - day,
        });
        if (id !== 'catalogue')
          await trackedProductsRepo.setTrackedProductFavourite(db, id, true, past - day);
        if (id === 'linked')
          expect(
            (
              await brandProductsRepo.linkCard(db, {
                id: 'linked-1',
                brandProductId: 'food',
                trackedProductId: id,
                unitMultiplier: 2,
                isPrimary: true,
                linkSource: 'manual',
                linkedAt: past - day,
              })
            ).ok,
          ).toBe(true);
        for (const [i, price] of [15000n, 21000n].entries()) {
          const at = past + i * day;
          await trackedProductsRepo.recordTrackedProductLook(db, {
            trackedProductId: id,
            observedAt: at,
            offersHash: id + i,
            rows: [
              {
                id: newId(),
                trackedProductId: id,
                observedAt: at,
                status: 'ok',
                rank: 1,
                sellerName: id === 'star' ? 'PETNOSSA' : id,
                sellerRef: id + '-store',
                price,
                finalPrice: null,
                offeredStock: 1,
              },
            ],
          });
        }
      }
      await trackedProductsRepo.addTrackedProduct(db, {
        id: 'future-favourite',
        marketplaceCode: 'trendyol',
        productRef: 'future-favourite',
        productUrl: 'https://example.invalid/future',
        label: 'future',
        isActive: true,
        watchedBrandId: 'felicia',
        addedAt: past + 2 * day,
      });
      const periodQuery = (at: number, all = false) =>
        new URLSearchParams({
          brand: 'Felicia',
          market: 'trendyol',
          from: turkeyDate(at),
          to: turkeyDate(at),
          ...(all ? { scope: 'all' } : {}),
        }).toString();
      const overviewAt = async (at: number, all = false) => {
        const res = await overview(
          request('/api/brand-reports/overview?' + periodQuery(at, all)),
          routeContext(),
        );
        expect(res.status).toBe(200);
        return (await res.json()) as import('@/lib/server/overview').Overview;
      };
      const listed = await overviewAt(past);
      expect(listed.cards.map((c) => c.id).sort()).toEqual(['linked', 'star']);
      expect(listed.cohorts.active).toHaveLength(2);
      const linkedOnly = await overview(
        request('/api/brand-reports/overview?' + periodQuery(past) + '&scope=linked'),
        routeContext(),
      );
      expect((await linkedOnly.json()).cards).toMatchObject([{ id: 'linked' }]);
      expect(listed.prices.rows).toMatchObject([
        { id: 'linked', psf: { alarm: true, discount: 25 }, loss: null },
      ]);
      expect(listed.buybox).toHaveLength(2);
      expect(listed.cuts).toMatchObject([{ product: 'linked', pct: 25 }]);
      expect(listed.findings.map((f) => f.kind)).toEqual(['belowReferencePrice']);
      const all = await overviewAt(past, true);
      expect(all.cards.map((c) => c.id).sort()).toEqual(['catalogue', 'linked', 'star']);
      expect(all.trend.at(-1)).toMatchObject({ sellers: 3, price: '15000' });
      expect(all.findings).toContainEqual(
        expect.objectContaining({ kind: 'brandRefDisagreement', product: 'catalogue' }),
      );
      const allCounts = await sellerPeriod(
        request('/api/brand-reports/seller-period?' + periodQuery(past, true)),
        routeContext(),
      );
      expect(await allCounts.json()).toMatchObject({ active: 3 });
      const later = await overviewAt(past + day);
      expect(later.cuts).toHaveLength(0);
      expect(later.findings).toHaveLength(0);
      expect(later.buybox.map((c) => c.wins)).toEqual([1, 1]);
      expect(later.trend.at(-1)).toMatchObject({ sellers: 2, price: '21000' });
      expect((await overviewAt(past - 2 * day)).cards).toHaveLength(0);

      const combined = await queryListings({}, 3);
      expect(combined.total).toBe(4);
      expect(combined.rows).toHaveLength(3);
      const page2 = await queryListings({ page: '2' }, 3);
      expect(page2.rows).toHaveLength(1);
      expect(new Set([...combined.rows, ...page2.rows].map((r) => r.id)).size).toBe(4);
      const search = await queryListings({ q: '  FELİCİA TAVUKLU  ' });
      expect(search.total).toBe(1);
      expect(search.rows[0]).toMatchObject({
        id: 'favourite:star',
        unlinked: true,
        stock: null,
        referencePrice: '—',
        lanes: [
          {
            trackedId: 'star',
            detail: { buyboxSeller: 'PETNOSSA', buyboxPrice: '21000', brandProduct: null },
          },
        ],
      });
      const csv = exportRows(search.rows, defaults(), ';');
      expect(csv).toContain('Eşleşmedi');
      expect(csv).not.toContain('Eşleşti');
      const sorted = await queryListings(
        { filters: JSON.stringify({ seller: 'petnossa' }) },
        1,
        comparator({ id: 'name', direction: 'asc' }),
      );
      expect(sorted.total).toBe(2);
      expect(sorted.rows[0]?.id).toBe('favourite:star');
      await trackedProductsRepo.setTrackedProductFavourite(db, 'star', false, now);
      expect((await queryListings({ q: 'test-star' })).total).toBe(0);
      // More than one worker batch, including retry rows and a future timestamp.
      for (const channel of ['email', 'sms'] as const) {
        await notificationDeliveriesRepo.enqueueDeliveries(
          db,
          Array.from({ length: 666 }, (_, i) => ({
            id: newId(),
            subjectType: 'bandViolation' as const,
            subjectId: newId(),
            channel,
            state: 'pending' as const,
            attempts: i % 3,
            lastError: null,
            createdAt: now + i,
            sentAt: null,
          })),
        );
        expect(await notificationDeliveriesRepo.pendingDeliveries(db, channel, 500, now + 664)).toHaveLength(
          1,
        );
      }
      // Send with both old queues populated, without activating any delivery channel.
      process.env.SMTP_HOST = 'smtp.invalid';
      process.env.SMTP_FROM = 'app@example.invalid';
      const from = turkeyDate(now - 86400000),
        to = turkeyDate(now);
      const sendPayload = { from, to, recipient: 'single@example.invalid', cards: ['trendyol'] };
      const once = (overrides: Record<string, unknown> = {}) =>
        mailOnce(request('/api/brand-reports/buybox/send', { ...sendPayload, ...overrides }), routeContext());
      expect((await once()).status).toBe(400);
      const selectCard = async (id: string, add: boolean) => {
        const response = await changeCards(
          request('/api/brand-reports/buybox', { ids: [id], add }),
          routeContext(),
        );
        expect(response.status).toBe(200);
        return JSON.parse((await configRepo.getAppSetting(db, reportKey))!.value);
      };
      expect(await selectCard('trendyol', true)).toEqual(['trendyol']);
      expect(await selectCard('hepsiburada', true)).toEqual(['trendyol', 'hepsiburada']);
      expect(await selectCard('hepsiburada', false)).toEqual(['trendyol']);
      expect((await once({ recipient: 'a@example.invalid, b@example.invalid' })).status).toBe(400);
      expect((await once({ from: '1990-01-01' })).status).toBe(400);
      expect((await once({ cards: ['other'] })).status).toBe(409);
      delete process.env.SMTP_HOST;
      expect((await once()).status).toBe(409);
      expect(mailSpy).not.toHaveBeenCalled();
      process.env.SMTP_HOST = 'smtp.invalid';
      expect((await once()).status).toBe(200);
      expect(mailSpy).toHaveBeenCalledTimes(1);
      expect(mailSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          to: [sendPayload.recipient],
          attachments: [expect.objectContaining({ filename: 'Buybox-' + from + '-' + to + '.xlsx' })],
        }),
      );
      const zip = await JSZip.loadAsync(mailSpy.mock.calls[0]![0].attachments[0]!.content);
      expect(zip.file(/^xl\/worksheets\/sheet\d+\.xml$/)).toHaveLength(3);
      expect(zip.file('xl/charts/c2_0.xml')).not.toBeNull();
      expect(await configRepo.getAppSetting(db, reportMail)).toBeUndefined();
      mailSpy.mockRejectedValueOnce(new Error('sensitive error'));
      const rejected = await once();
      expect(rejected.status).toBe(502);
      expect(await rejected.text()).not.toContain('sensitive error');
      for (const channel of ['email', 'sms'] as const) {
        expect(await configRepo.getAppSetting(db, 'notifications.start.' + channel)).toBeUndefined();
        expect(await notificationDeliveriesRepo.pendingDeliveries(db, channel, 700)).toHaveLength(666);
        await notificationDeliveriesRepo.suppressBacklog(db, channel);
        expect(await notificationDeliveriesRepo.pendingDeliveries(db, channel, 500)).toHaveLength(0);
        const history = await notificationDeliveriesRepo.countByChannelAndState(db);
        expect(history).toContainEqual({ channel, state: 'suppressed', n: 666 });
      }
      // Disposable database only. The fake transport never opens a connection.
      const at = Date.parse(turkeyDate(now) + 'T08:00:00+03:00') + 86400000;
      const sendMail = vi.fn(async (_message: unknown) => undefined);
      const run = (time: number) =>
        sendDailyReport(db, time, async () => ({ sendMail }), {
          ...process.env,
          SMTP_HOST: 'smtp.invalid',
          SMTP_FROM: 'test@example.invalid',
        });
      for (const [key, value] of [
        [reportKey, '["trendyol"]'],
        [reportMail, 'reports@example.invalid'],
        ['global.systemPause', 'false'],
      ] as const) {
        await configRepo.setAppSetting(
          db,
          { key, value, updatedBy: 'test', updatedAt: at - 120000 },
          newId(),
        );
      }
      await run(at - 60000);
      expect(sendMail).not.toHaveBeenCalled();
      await Promise.all([run(at), run(at)]);
      await run(at + 60000);
      expect(sendMail).toHaveBeenCalledTimes(1);
      expect(sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: ['reports@example.invalid'],
          attachments: [
            expect.objectContaining({
              filename: 'Buybox-' + turkeyDate(now) + '.xlsx',
              content: expect.any(Buffer),
            }),
          ],
        }),
      );
      {
        // Exercise the same PostgreSQL hooks as a real worker, without starting timers.
        const sample = 'offer-cadence';
        const market = 'trendyol',
          ref = '7234567';
        const t = now - 86400000;
        const seller = {
          id: newId(),
          marketplaceCode: market,
          sellerRef: ref,
          sellerName: 'Test',
          seenAt: t,
        };
        await competitorSellersRepo.recordSeenSellers(db, [seller]);
        await trackedProductsRepo.addTrackedProduct(db, {
          id: sample,
          marketplaceCode: market,
          productRef: '9914',
          productUrl: '/p-9914',
          label: 'Test',
          isActive: true,
          addedAt: t,
          watchedBrandId: 'felicia',
        });
        const look = async (
          at: number,
          mode: 'ok' | 'noOffers' | 'fetchFailed',
          stock: number | null = null,
        ) => {
          await trackedProductsRepo.recordTrackedProductLook(db, {
            trackedProductId: sample,
            observedAt: at,
            offersHash: mode === 'fetchFailed' ? null : mode + stock,
            rows: [
              {
                id: newId(),
                trackedProductId: sample,
                observedAt: at,
                status: mode,
                rank: 1,
                sellerName: null,
                sellerRef: mode === 'ok' ? ref : null,
                price: mode === 'ok' ? 150n : null,
                finalPrice: null,
                offeredStock: stock,
              },
            ],
          });
        };
        const state = async () => (await brandReportsRepo.storefrontActivity(db)).get(market + '::' + ref);
        const due = async (at: number) =>
          (
            await trackedProductsRepo.listProductsToScrape(db, {
              marketplaceCode: market,
              notScrapedSinceMs: at,
            })
          ).some((p) => p.id === sample);
        await look(t, 'ok');
        await queueNewSellerIdentities(db, [seller], t);
        const initialReceipt = await configRepo.getAppSetting(db, 'brand.identity.checked.' + seller.id);
        expect(initialReceipt?.updatedAt).toBe(t);
        expect(await due(t + 1)).toBe(true); // no ratings data yet
        await trackedProductsRepo.setTrackedProductRating(db, sample, 0, null);
        expect(await due(now - 1)).toBe(false);
        expect(await due(now)).toBe(true);
        const dailyPage = await trackedList(
          request('/api/tracked-products?frequency=daily&limit=1'),
          routeContext(),
        );
        expect(await dailyPage.json()).toMatchObject({
          total: 1,
          products: [{ id: sample, frequency: 'daily', nextEligibleAt: now }],
        });
        expect(await trackedProductsRepo.cadenceCounts(db, market, now - 1)).toMatchObject({
          daily: 1,
          waiting: 1,
        });
        expect(
          (
            await trackedProductsRepo.listBrandProductsToScrape(db, {
              marketplaceCode: market,
              watchedBrandId: 'felicia',
              notScrapedSinceMs: now - 1,
              limit: 25,
            })
          ).some((p) => p.id === sample),
        ).toBe(false);
        await trackedProductsRepo.setTrackedProductFavourite(db, sample, true, t + 1);
        expect(await due(t + 2)).toBe(true);
        await trackedProductsRepo.setTrackedProductFavourite(db, sample, false, t + 2);
        expect(
          (
            await Promise.all([
              trackedProductsRepo.claimDailyCard(db, sample, now),
              trackedProductsRepo.claimDailyCard(db, sample, now),
            ])
          ).sort(),
        ).toEqual([false, true]);
        await look(now, 'ok');
        expect(await state()).toMatchObject({ status: 'active', offerCount: 1, lastOfferAt: now });
        await look(now + 1, 'fetchFailed');
        expect(await state()).toMatchObject({ status: 'unknown', lastOfferAt: now });
        expect((await returningSellers(db, market, [ref])).size).toBe(0);
        await look(now + 2, 'ok', 0);
        expect(await state()).toMatchObject({ status: 'passive', offerCount: 0, lastOfferAt: now });
        expect(await due(now + 3)).toBe(true);
        await look(now + 3, 'noOffers');
        await db.db.execute(sql`UPDATE job_queue SET state='done' WHERE payload::jsonb->>'sellerRef'=${ref}`);
        const before = await returningSellers(db, market, [ref]);
        expect(before.get(ref)).toBe(t);
        await look(now + 4, 'ok');
        await queueNewSellerIdentities(db, [seller], now + 4, before);
        expect((await configRepo.getAppSetting(db, 'brand.identity.checked.' + seller.id))?.updatedAt).toBe(
          now + 4,
        );
        expect((await returningSellers(db, market, [ref])).size).toBe(0);
        expect(
          (
            await db.db.execute(
              sql`SELECT count(*)::int AS n FROM job_queue WHERE payload::jsonb->>'sellerRef'=${ref}`,
            )
          ).rows[0]?.n,
        ).toBe(2);
        await trackedProductsRepo.setTrackedProductRating(db, sample, 1, 5);
        expect(await due(now + 6)).toBe(true);
      }
    } finally {
      await db.close();
      await globalThis.__buyboxAppDb?.close();
      globalThis.__buyboxAppDb = undefined;
      globalThis.__buyboxAppDbUrl = undefined;
      process.env = { ...env };
    }
  },
  30000,
);
