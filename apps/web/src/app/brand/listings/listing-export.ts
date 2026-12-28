import type { Id, Lane } from './columns';
import { cardValue, fields } from './column-values';
import type { ListingRow } from './listings-data';

type Value = string | number | null;
type Format = 'money' | 'percent' | 'quantity' | 'text';
type Field<T> = {
  label: string;
  format?: Format;
  signed?: boolean;
  read: (data: T, row: ListingRow) => Value;
};
const money = (kurus?: string | null) => (kurus == null ? null : Number(kurus) / 100);
const common: Partial<Record<Id, Field<ListingRow>[]>> = {
  name: [
    { label: 'Ürün adı', read: (r) => r.name },
    { label: 'Barkod', read: (r) => r.barcode },
  ],
  stockProduct: [{ label: 'Stok ürünü', read: (r) => (r.unlinked ? null : r.name) }],
  category: [
    { label: 'Kategori', read: (r) => r.category ?? null },
    { label: 'Marka', read: (r) => r.brand ?? null },
  ],
  stock: [
    { label: 'Birim fiyat', format: 'money', read: (r) => money(r.unitPriceKurus) },
    { label: 'PSF', format: 'money', read: (r) => money(r.referencePriceKurus) },
    { label: 'Stok', format: 'quantity', read: (r) => (r.stock == null ? null : Number(r.stock)) },
  ],
};
function perMarket(id: Id): Field<Lane>[] {
  switch (id) {
    case 'price':
      return [
        { label: 'Fiyat', format: 'money', read: (l) => money(l.detail?.buyboxPrice) },
        { label: 'Adet', format: 'quantity', read: (l, r) => (r.unlinked ? null : l.multiplier) },
      ];
    case 'deviation':
      return [{ label: 'Buybox sapması', format: 'percent', signed: true, read: (l) => l.deviation }];
    case 'match':
      return [{ label: 'Eşleşme', read: (l, r) => (!r.unlinked && l.trackedId ? 'Eşleşti' : 'Eşleşmedi') }];
    case 'profit':
      return [
        {
          label: 'Tahmini kâr',
          format: 'money',
          signed: true,
          read: (l, r) =>
            l.detail?.profitMissing ? cardValue('profit', l, r) : money(l.detail?.profit?.profit),
        },
        {
          label: 'Kâr oranı',
          format: 'percent',
          signed: true,
          read: (l) => (l.detail?.profit ? l.detail.profit.profitPct / 100 : null),
        },
      ];
    case 'commission':
      return [
        {
          label: fields.commission,
          format: 'percent',
          read: (l) => (l.detail?.profit ? l.detail.profit.commissionRate / 100 : null),
        },
        {
          label: 'Komisyon kaynağı',
          read: (l) =>
            l.detail?.profit
              ? l.detail.profit.commissionSource === 'default'
                ? 'Varsayılan'
                : 'Tarife'
              : null,
        },
      ];
    case 'card':
      return [
        { label: 'Kart', read: (l) => l.detail?.label ?? null },
        { label: 'Kart kodu', read: (l) => l.ref ?? null },
        { label: 'Takip', read: (l) => (l.detail ? (l.detail.isActive ? 'Aktif' : 'Duraklatıldı') : null) },
      ];
    case 'buybox':
      return [
        { label: fields.buybox, format: 'money', read: (l) => money(l.detail?.buyboxPrice) },
        {
          label: 'Kuponlu',
          read: (l) =>
            l.detail?.buyboxPrice == null
              ? null
              : l.detail.buyboxPriceSource === 'finalPrice'
                ? 'Evet'
                : 'Hayır',
        },
      ];
    case 'unitBuybox':
      return [{ label: fields[id], format: 'money', read: (l) => money(l.detail?.unitPrice) }];
    case 'psf':
      return [{ label: fields[id], format: 'money', read: (l) => money(l.detail?.referencePrice) }];
    case 'min':
      return [{ label: fields[id], format: 'money', read: (l) => money(l.detail?.minPrice) }];
    case 'upper':
      return [
        { label: fields[id], format: 'money', read: (l) => money(l.detail?.upperBound) },
        {
          label: 'Üst sınır kaynağı',
          read: (l) =>
            l.detail?.upperBound == null ? null : l.detail.upperBoundIsReferencePrice ? 'PSF' : 'Max',
        },
      ];
    case 'breakEven':
      return [{ label: fields[id], format: 'money', read: (l) => money(l.detail?.profit?.breakEvenPrice) }];
    case 'multiplier':
      return [{ label: fields[id], format: 'quantity', read: (l, r) => (r.unlinked ? null : l.multiplier) }];
    case 'sellers':
      return [{ label: 'Satıcı sayısı', format: 'quantity', read: (l) => l.detail?.sellerCount ?? null }];
    case 'last':
    case 'seller':
    case 'favourite':
    case 'status':
    case 'violation':
      return [
        {
          label: fields[id],
          read: (l, r) => {
            const value = cardValue(id, l, r);
            return value === '—' ? null : value;
          },
        },
      ];
    default:
      return [];
  }
}
export function listingTable(rows: ListingRow[], ids: Id[]) {
  const productFields = ids.flatMap((id) => common[id] ?? []);
  const marketFields = ids.flatMap((id) => perMarket(id).map((field) => ({ ...field, id })));
  const counts = new Map<string, number>();
  const grouped = rows.map((row) => {
    const markets = new Map<string, Lane[]>();
    for (const lane of row.lanes) {
      const group = markets.get(lane.market) ?? [];
      group.push(lane);
      markets.set(lane.market, group);
      counts.set(lane.market, Math.max(group.length, counts.get(lane.market) ?? 0));
    }
    return { row, markets };
  });
  // A second card on the same marketplace must not overwrite the first.
  const slots = Array.from(counts).flatMap(([market, count]) =>
    Array.from({ length: count }, (_, index) => ({ market, index })),
  );
  const columns = [
    ...productFields.map((field) => ({ ...field, market: '' })),
    ...slots.flatMap(({ market, index }) =>
      marketFields.map((field) => ({
        ...field,
        market,
        label: market + (index ? ' ' + (index + 1) : '') + ' · ' + field.label,
      })),
    ),
  ];
  const values = grouped.map(({ row, markets }) => [
    ...productFields.map((field) => field.read(row, row)),
    ...slots.flatMap(({ market, index }) => {
      const lane = markets.get(market)?.[index];
      return marketFields.map((field) =>
        lane && (lane.trackedId || field.id === 'match') ? field.read(lane, row) : null,
      );
    }),
  ]);
  return { columns, values };
}
