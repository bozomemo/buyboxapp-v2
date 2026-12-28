import { recent, bounds, isRange } from '@/components/brand-date/dates';
import { brandProductsRepo, trackedProductsRepo } from '@buybox/db';
import { getAppDb } from '@/lib/server/db';
import { productRow, favouriteRows, type ListingRow } from './listings-data';
import { matches, readFilters, foldSearch } from './column-values';

export type ListingParams = {
  q?: string;
  page?: string;
  view?: string;
  filters?: string;
  panel?: string;
  days?: string;
  from?: string;
  to?: string;
};

export async function queryListings(
  params: ListingParams,
  limit = 30,
  compare?: (a: ListingRow, b: ListingRow) => number,
  exportLimit?: number,
) {
  const q = typeof params.q === 'string' ? params.q.trim() : '';
  const page = Math.max(1, Math.min(100000, Number.parseInt(params.page || '1', 10) || 1));
  const days = ['7', '30', '90'].includes(params.days ?? '') ? Number(params.days) : 30;
  const explicit = isRange(params.from, params.to);
  const range = explicit ? { from: params.from!, to: params.to! } : recent(days);
  const { sinceMs: since, untilMs: until } = bounds(range);
  const loadRow = (p: Parameters<typeof productRow>[0]) => productRow(p, since, until);
  const filters = readFilters(params.filters);
  const filtered = Object.keys(filters).length > 0;
  const db = getAppDb();
  const offset = (page - 1) * limit;
  let total = 0;
  const rows: ListingRow[] = [];
  const needle = foldSearch(q);
  // Stock products, then standalone favourites. Apply the page only once across
  // both sources. Plain navigation needs at most one batch from each source.
  async function collect<T>(
    fetchBatch: (start: number, size: number) => Promise<{ rows: T[]; total: number }>,
    terms: (item: T) => (string | null | undefined)[],
    hydrate: (items: T[]) => Promise<ListingRow[]>,
  ) {
    if (!exportLimit && !filtered && !needle && !compare) {
      const remaining = limit - rows.length;
      const batch = await fetchBatch(Math.max(0, offset - total), remaining || 1);
      total += batch.total;
      if (remaining && batch.rows.length) rows.push(...(await hydrate(batch.rows)));
      return;
    }
    for (let start = 0; !exportLimit || total <= exportLimit;) {
      const batch = await fetchBatch(start, limit);
      const candidates = batch.rows.filter(
        (item) => !needle || terms(item).some((value) => foldSearch(value ?? '').includes(needle)),
      );
      if (!exportLimit && !filtered && !compare) {
        const slice = candidates.slice(Math.max(0, offset - total), Math.max(0, offset + limit - total));
        if (slice.length) rows.push(...(await hydrate(slice)));
        total += candidates.length;
      } else if (candidates.length) {
        for (const row of await hydrate(candidates)) {
          if (!matches(row, filters)) continue;
          if (exportLimit || compare || (total >= offset && rows.length < limit)) rows.push(row);
          total++;
        }
      }
      start += batch.rows.length;
      if (!batch.rows.length || start >= batch.total) break;
    }
  }
  await collect(
    (offset, limit) => brandProductsRepo.queryBrandProducts(db, { limit, offset }),
    (p) => [p.name, p.barcode],
    (products) => Promise.all(products.map(loadRow)),
  );
  await collect(
    (offset, limit) =>
      trackedProductsRepo.queryTrackedProducts(db, {
        unlinkedFavouritesOnly: true,
        limit,
        offset,
        sort: 'label',
        sortDir: 'asc',
      }),
    (c) => [c.label, c.productRef, c.barcode, c.brandName],
    (cards) => favouriteRows(cards, since, until),
  );
  // A sorted page is sliced only after all candidate batches have been compared.
  if (compare) rows.sort(compare);
  return {
    rows: compare && !exportLimit ? rows.slice(offset, offset + limit) : rows,
    total,
    q,
    filters,
    filtered,
    range,
    page,
    limit,
    explicit,
    days,
  };
}
