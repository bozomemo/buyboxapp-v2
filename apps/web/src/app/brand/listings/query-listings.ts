import { recent, bounds, isRange } from '@/components/brand-date/dates';
import { brandProductsRepo } from '@buybox/db';
import { getAppDb } from '@/lib/server/db';
import { productRow, type ListingRow } from './listings-data';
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
  if (!filtered && !needle && !compare) {
    const batch = await brandProductsRepo.queryBrandProducts(db, { text: q, limit, offset });
    total = batch.total;
    rows.push(...(await Promise.all(batch.rows.map(loadRow))));
  } else {
    for (let start = 0; ;) {
      const batch = await brandProductsRepo.queryBrandProducts(db, { limit, offset: start });
      const candidates = batch.rows.filter(
        (p) => !needle || [p.name, p.barcode ?? ''].some((value) => foldSearch(value).includes(needle)),
      );
      if (!filtered && !compare) {
        const slice = candidates.slice(Math.max(0, offset - total), Math.max(0, offset + limit - total));
        rows.push(...(await Promise.all(slice.map(loadRow))));
        total += candidates.length;
      } else {
        const products = await Promise.all(candidates.map(loadRow));
        for (const product of products) {
          if (!matches(product, filters)) continue;
          if (compare || (total >= offset && rows.length < limit)) rows.push(product);
          total++;
        }
      }
      start += batch.rows.length;
      if (!batch.rows.length || start >= batch.total) break;
    }
  }

  // A sorted page is sliced only after all candidate batches have been compared.
  if (compare) rows.sort(compare);
  return {
    rows: compare ? rows.slice(offset, offset + limit) : rows,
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
