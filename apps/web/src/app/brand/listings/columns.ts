import { fields, type Field, cardValue, formatDeviation } from '@/app/brand/listings/column-values';
import type { ListingRow } from '@/app/brand/listings/listings-data';

export type Lane = ListingRow['lanes'][number];
const main = {
  image: 'Resim',
  name: 'Ürün bilgileri',
  category: 'Kategori / Marka',
  stock: 'Fiyat / Stok',
  price: 'Pazaryeri fiyatı',
  deviation: 'Buybox sapması',
  match: 'Eşleşme',
  actions: 'İşlemler',
};
export const labels = { ...main, ...fields };
export type Id = keyof typeof labels;
import type { Column } from '@/components/native-table/model';
export const columnIds = Object.keys(labels) as Id[];
export const filterable = (id: Id) => id !== 'image' && id !== 'actions';
export const shared = (id: Id) => ['image', 'name', 'stockProduct', 'category', 'stock'].includes(id);
export const defaults = (): Column[] =>
  columnIds.map((id) => ({
    id,
    visible: Object.hasOwn(main, id),
    label: labels[id],
    kind: filterable(id) ? 'text' : 'none',
    hint:
      id === 'price'
        ? 'En düşük güncel Buybox fiyatına göre sırala'
        : id === 'deviation'
          ? 'Güncel fiyatın dönem ortalamasından farkı'
          : id === 'stock'
            ? 'PSF’ye göre sırala'
            : undefined,
    pin: null,
    width:
      (
        {
          image: 75,
          name: 184,
          category: 125,
          stock: 128,
          price: 202,
          deviation: 128,
          match: 119,
          actions: 108,
          card: 242,
          stockProduct: 220,
          profit: 188,
          last: 173,
        } as Partial<Record<Id, number>>
      )[id] ?? 150,
  }));
export const storage = 'brand.listings.native.columns.v1';
export type Sort = { id: Id; direction: 'asc' | 'desc' };
export function readSort(raw?: string): Sort | null {
  if (!raw) return null;
  const [key, direction, ...rest] = raw.split('.');
  const id = columnIds.find((i) => i === key && filterable(i));
  return id && !rest.length && (direction === 'asc' || direction === 'desc') ? { id, direction } : null;
}
const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
function sortKey(row: ListingRow, id: Id): string | number | null {
  const live = row.lanes.filter((l) => l.trackedId);
  // Price-based comparisons use the lowest priced active card of a stock item.
  const best =
    live
      .filter((l) => l.detail?.buyboxPrice != null)
      .sort((a, b) => Number(a.detail?.buyboxPrice) - Number(b.detail?.buyboxPrice))[0] ?? live[0];
  const card = best?.detail;
  switch (id) {
    case 'stockProduct':
      return row.unlinked ? null : row.name;
    case 'name':
      return row.name;
    case 'category':
      return row.category ?? row.brand ?? null;
    case 'stock':
      return row.referencePrice === '—'
        ? null
        : Number(row.referencePrice.replace(/[^\d,-]/g, '').replace(',', '.'));
    case 'match':
      return row.unlinked ? 0 : live.length;
    case 'deviation':
      return best?.deviation ?? null;
    case 'price':
    case 'buybox':
      return card?.buyboxPrice == null ? null : Number(card.buyboxPrice);
    case 'unitBuybox':
      return card?.unitPrice == null ? null : Number(card.unitPrice);
    case 'psf':
      return card?.referencePrice == null ? null : Number(card.referencePrice);
    case 'min':
      return card?.minPrice == null ? null : Number(card.minPrice);
    case 'upper':
      return card?.upperBound == null ? null : Number(card.upperBound);
    case 'multiplier':
      return row.unlinked ? null : (best?.multiplier ?? null);
    case 'sellers':
      return card?.sellerCount ?? null;
    case 'seller':
      return card?.buyboxSeller ?? null;
    case 'favourite':
      return Number(live.some((l) => l.detail?.isFavourite));
    case 'violation':
      return card?.openViolation ? -card.openViolation.since : null;
    case 'commission':
      return card?.profit?.commissionRate ?? null;
    case 'profit':
      return card?.profit ? Number(card.profit.profit) : null;
    case 'breakEven':
      return card?.profit?.breakEvenPrice == null ? null : Number(card.profit.breakEvenPrice);
    case 'last':
      return card?.lastScrapedAt ?? null;
    case 'status':
    case 'card':
      return best ? cardValue(id, best, row) : null;
    default:
      return null;
  }
}
export function comparator(sort: Sort) {
  const cache = new WeakMap<ListingRow, ReturnType<typeof sortKey>>();
  function value(row: ListingRow) {
    if (!cache.has(row)) cache.set(row, sortKey(row, sort.id));
    return cache.get(row) ?? null;
  }
  return (a: ListingRow, b: ListingRow) => {
    const x = value(a),
      y = value(b);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    const cmp =
      typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y));
    return (sort.direction === 'asc' ? 1 : -1) * cmp;
  };
}
export function cellText(row: ListingRow, id: Id, lane: Lane) {
  switch (id) {
    case 'image':
      return row.image ?? '';
    case 'name':
      return [row.name, row.barcode].filter(Boolean).join(' · ');
    case 'category':
      return [row.category, row.brand].filter(Boolean).join(' · ');
    case 'stock':
      return 'Birim ' + row.unitPrice + ' · PSF ' + row.referencePrice + ' · Stok ' + (row.stock ?? '—');
    case 'price':
      return lane.price + (lane.multiplier > 1 ? ' ×' + lane.multiplier : '');
    case 'deviation':
      return formatDeviation(lane.deviation);
    case 'match':
      return !row.unlinked && lane.trackedId ? 'Eşleşti' : 'Eşleşmedi';
    case 'actions':
      return lane.ref ?? '';
    default:
      return cardValue(id as Field, lane, row);
  }
}
export function exportRows(rows: ListingRow[], columns: Column[], delimiter: ';' | '\t') {
  const ids = columns
    .filter((c) => c.visible && c.id !== 'actions' && c.id !== 'image')
    .map((c) => c.id as Id);
  const escape = (value: string) => {
    const clean = value.replace(/[\t\r\n]+/g, ' ');
    const safe = /^\s*[=+\-@]/.test(clean) ? "'" + clean : clean;
    return delimiter === '\t' ? safe : '"' + safe.replaceAll('"', '""') + '"';
  };
  const lines = [
    ['Pazaryeri', ...ids.map((id) => labels[id])],
    ...rows.flatMap((row) =>
      row.lanes.map((lane) => [lane.market, ...ids.map((id) => cellText(row, id, lane))]),
    ),
  ];
  return lines.map((line) => line.map(escape).join(delimiter)).join('\r\n');
}
