import { matchedSellerStocks } from '@/lib/server/hepsiburada-stock';
/**
 * Tracked-product detail (doc 06 §12.2's detail-screen entry, customer feedback 2026-08-25):
 * every seller on a watched product, their prices and their stock, plus how those moved.
 *
 * The listings detail route next door (`api/listings/[id]`) answers "why is our price what it
 * is" and so returns a cost waterfall, an engine state and a submission history. None of that
 * exists here and none of it ever will: a tracked product is one we do **not** sell, held in a
 * table `Reprice`/`ObserveBuybox` never query (see `trackedProducts` in `schema/sqlite.ts`).
 * What is left is the observation itself, which is what this returns.
 *
 * The shaping is in `lib/tracked-product-sellers.ts` under test; this route is the plumbing.
 */
import { NextResponse } from 'next/server';
import { bounds, isRange } from '@/components/brand-date/dates';
import { brandProductsRepo, trackedProductsRepo } from '@buybox/db';

import { withBrand } from '@/lib/product-name';
import { getAppDb } from '@/lib/server/db';
import { seriesBySeller, summariseLooks } from '@/lib/tracked-product-sellers';
import { withPermission } from '@/lib/server/auth/guard';

/** Same span the listing detail's price chart defaults to, for the same reason. */
const HISTORY_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

async function getHandler(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const appDb = getAppDb();
  const nowMs = Date.now();

  const product = await trackedProductsRepo.getTrackedProduct(appDb, id);
  if (!product) return NextResponse.json({ error: 'Takip edilen ürün bulunamadı.' }, { status: 404 });

  const search = new URL(request.url).searchParams;
  if (search.get('view') === 'buybox-share') {
    const from = search.get('from') ?? '';
    const to = search.get('to') ?? '';
    if (!isRange(from, to)) return NextResponse.json({ error: 'Geçersiz dönem.' }, { status: 400 });
    const { sinceMs, untilMs } = bounds({ from, to });
    const winners = (await trackedProductsRepo.trackedProductObservationsSince(appDb, id, sinceMs, untilMs))
      .filter((row) => row.status === 'ok' && row.rank === 1)
      .map((row) => ({ at: row.observedAt, ref: row.sellerRef, name: row.sellerName }));
    const looks = new Map<number, string | null>();
    const labels = new Map<string, string>();
    for (const row of winners) {
      const name = row.name?.trim();
      const key = row.ref ? 'id:' + row.ref : name ? 'name:' + name.toLocaleLowerCase('tr') : null;
      if (key) labels.set(key, name || labels.get(key) || row.ref!);
      if (!looks.has(row.at)) looks.set(row.at, key);
      else if (looks.get(row.at) !== key) looks.set(row.at, null);
    }
    const counts = new Map<string, number>();
    for (const key of looks.values()) if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    const holders = Array.from(counts, ([key, count]) => ({ key, count, name: labels.get(key)! })).sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'tr'),
    );
    return NextResponse.json({ holders });
  }

  const sinceParam = new URL(request.url).searchParams.get('sinceMs');
  const sinceMs = sinceParam ? Number(sinceParam) : nowMs - HISTORY_WINDOW_MS;
  const bounded = search.get('view') === 'price-history';
  const from = search.get('from') ?? '',
    to = search.get('to') ?? '';
  if (bounded && !isRange(from, to)) return NextResponse.json({ error: 'Geçersiz dönem.' }, { status: 400 });
  const period = bounded ? bounds({ from, to }) : null;
  if (!period && !Number.isSafeInteger(sinceMs)) {
    return NextResponse.json({ error: 'Geçersiz başlangıç tarihi.' }, { status: 400 });
  }
  const rows = await trackedProductsRepo.trackedProductObservationsSince(
    appDb,
    id,
    period?.sinceMs ?? sinceMs,
    period?.untilMs,
  );

  const links = await brandProductsRepo.cardLinksForTrackedProducts(appDb, [id]);
  const stock = links.get(id);
  const looks = summariseLooks(rows);
  let latestLook = looks[looks.length - 1] ?? null;
  // A stable offer can predate the history window or a transient error. Resolve the
  // current snapshot separately and keep the chart and error log strictly historical.
  let sellerRows = rows;
  if (
    !bounded &&
    product.lastOffersHash &&
    product.lastScrapedAt != null &&
    product.lastScrapedAt >= sinceMs &&
    (!latestLook ||
      (product.lastScrapedAt > latestLook.observedAt &&
        (latestLook.status === 'fetchFailed' || latestLook.status === 'parseFailed')))
  ) {
    const current = await trackedProductsRepo.latestTrackedProductObservations(appDb, id);
    if (current.length > 0) {
      latestLook = summariseLooks(current)[0] ?? null;
      if (current[0]!.observedAt < sinceMs) sellerRows = [...current, ...rows];
    }
  }
  const sellers = seriesBySeller(sellerRows, latestLook?.observedAt ?? null);
  const projected = bounded ? new Map<string,number>() : await matchedSellerStocks(appDb, product, stock,
    sellers.flatMap(s => s.current && s.sellerRef ? [s.sellerRef] : []));

  return NextResponse.json({
    product: {
      id: product.id,
      unitPsf: stock?.referencePrice.toString() ?? null,
      marketplaceCode: product.marketplaceCode,
      productRef: product.productRef,
      productUrl: product.productUrl,
      // `Marka - Ürün Adı` (customer feedback 2026-08-25) — see `withBrand`; the same shape the
      // grid this screen is reached from shows.
      label: withBrand(product.label, product.brandName),
      isActive: product.isActive,
      addedAt: product.addedAt,
      /**
       * When the scrape last looked. Since Faz 4 a look is only stored when the offer set moved,
       * so `latestLook` below is the last look that *changed* — on a product whose price has
       * held for a week the two are a week apart, and reading the observation as the look would
       * report a perfectly healthy product as unchecked.
       */
      lastScrapedAt: product.lastScrapedAt ?? null,
    },
    window: bounded ? bounds({ from, to }) : { sinceMs, untilMs: nowMs },
    latestLook: latestLook
      ? { observedAt: latestLook.observedAt, status: latestLook.status, offers: latestLook.offers }
      : null,
    looks: looks.map((l) => ({
      observedAt: l.observedAt,
      status: l.status,
      offers: l.offers,
      buyboxPrice: l.buyboxPrice?.toString() ?? null,
    })),
    sellers: sellers.map((s) => ({
      key: s.key,
      sellerName: s.sellerName,
      sellerRef: s.sellerRef,
      unverifiedKey: s.unverifiedKey,
      current: s.current
        ? {
            observedAt: s.current.observedAt,
            rank: s.current.rank,
            price: s.current.price?.toString() ?? null,
            finalPrice: s.current.finalPrice?.toString() ?? null,
            offeredStock: s.current.offeredStock ?? projected.get(s.sellerRef ?? "") ?? null,
            stockFromHepsiburada: s.current.offeredStock == null && projected.has(s.sellerRef ?? ""),
            sellerRating: s.current.sellerRating,
            dispatchTime: s.current.dispatchTime,
            hasPromotion: s.current.hasPromotion,
            promotionText: s.current.promotionText,
          }
        : null,
      previousPrice: s.previousPrice?.toString() ?? null,
      firstSeenAt: s.firstSeenAt,
      lastSeenAt: s.lastSeenAt,
      points: s.points
        .filter((p) => bounded || p.observedAt >= sinceMs)
        .map((p) => ({
          observedAt: p.observedAt,
          rank: p.rank,
          price: p.price?.toString() ?? null,
          finalPrice: p.finalPrice?.toString() ?? null,
          offeredStock: p.offeredStock,
          sellerRating: p.sellerRating,
          dispatchTime: p.dispatchTime,
          hasPromotion: p.hasPromotion,
          promotionText: p.promotionText,
        })),
    })),
  });
}

export const GET = withPermission('view', getHandler);
