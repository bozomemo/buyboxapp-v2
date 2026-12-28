import { listingTable } from './listing-export';
import {
  basisNames,
  compareValues,
  pickLane,
  type Basis,
  type LaneSort,
} from '@/components/native-table/lane-sort';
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
        ? 'Pazaryeri veya fiyat seçerek sırala'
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
export type { Basis };
export type Sort = LaneSort<Id>;
export const isLaneColumn = (id: Id) => !shared(id) && filterable(id);

export function readSort(raw?: string): Sort | null {
  if (!raw || typeof raw !== 'string') return null;
  const [key, direction, basis, ...rest] = raw.split('.');
  const id = columnIds.find((i) => i === key && filterable(i));
  if (!id || rest.length || (direction !== 'asc' && direction !== 'desc')) return null;
  if (basis === undefined) return { id, direction };
  if (!isLaneColumn(id) || !Object.hasOwn(basisNames, basis)) return null;
  return { id, direction, basis: basis as Basis };
}

type Value = string | number;
function laneValue(row: ListingRow, lane: Lane, id: Id): Value | null {
  const card = lane.detail;
  if (id === 'match') return Number(!row.unlinked && !!lane.trackedId);
  if (!lane.trackedId) return null;
  switch (id) {
    case 'deviation':
      return lane.deviation;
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
      return row.unlinked ? null : lane.multiplier;
    case 'sellers':
      return card?.sellerCount ?? null;
    case 'seller':
      return card?.buyboxSeller?.trim() || null;
    case 'favourite':
      return card ? Number(card.isFavourite) : null;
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
    case 'card': {
      const text = cardValue(id, lane, row);
      return text === '—' ? null : text;
    }
    default:
      return null;
  }
}

// The server comparator and the cell marker must pick exactly the same card.
// Direction only orders products. It never swaps the chosen card within a product.
export function sortSource(row: ListingRow, { id, basis = 'min' }: Sort) {
  return pickLane(
    row.lanes,
    basis,
    (lane) => lane.market.toLowerCase(),
    (lane) => laneValue(row, lane, id),
    (lane) => !!lane.detail?.brandProduct?.isPrimary,
  );
}

function sortKey(row: ListingRow, sort: Sort): Value | null {
  switch (sort.id) {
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
    default:
      return sortSource(row, sort)?.value ?? null;
  }
}

export function comparator(sort: Sort) {
  const cache = new WeakMap<ListingRow, Value | null>();
  function value(row: ListingRow) {
    if (!cache.has(row)) cache.set(row, sortKey(row, sort));
    return cache.get(row) ?? null;
  }
  return (a: ListingRow, b: ListingRow) => {
    const x = value(a),
      y = value(b);
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    return (sort.direction === 'asc' ? 1 : -1) * compareValues(x, y);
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
  const table = listingTable(rows, ids);
  const lines = [
    table.columns.map((column) => column.label),
    ...table.values.map((line) =>
      line.map((value, i) => {
        if (value == null) return '';
        if (typeof value === 'string') return value;
        const format = table.columns[i]?.format;
        if (format === 'percent') return (value * 100).toFixed(2).replace('.', ',') + '%';
        return format === 'money' ? value.toFixed(2).replace('.', ',') : String(value);
      }),
    ),
  ];
  return lines.map((line) => line.map(escape).join(delimiter)).join('\r\n');
}
