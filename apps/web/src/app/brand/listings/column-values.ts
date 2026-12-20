import type { ListingRow } from './listings-data';
import type { ReportCard } from './card-report';
import { formatDateTime, formatDuration, formatMoney, formatNumber } from '@/lib/format';
const PROFIT_MISSING: Record<NonNullable<ReportCard['profitMissing']>, readonly [string, string]> = {
  noSettings: ['ayar yok', 'Kâr Ayarları ekranında desi tablosu ve sabit bedel kaydedilmemiş.'],
  noUnitPrice: ['birim fiyat yok', 'Stok ürününe birim fiyat girilmemiş.'],
  noDesi: ['desi yok', 'Stok ürününe desi girilmemiş.'],
  noDesiBand: ['desi bandı yok', 'Bu desi, Kâr Ayarları’ndaki desi tablosunun hiçbir satırına düşmüyor.'],
  noTariff: ['tarife yok', 'Bu ürünün barkoduyla eşleşen, bugün geçerli bir komisyon tarifesi yüklenmemiş.'],
  packCard: [
    'paket kartı',
    'Komisyon tarifesi tek ürün içindir; paket kartlarında kâr şimdilik hesaplanmıyor.',
  ],
  priceOutsideTariff: ['tarife dışı', 'Buybox fiyatı tarifenin hiçbir kademesine düşmüyor.'],
  noBuyboxPrice: ['buybox yok', 'Kartta okunmuş bir buybox fiyatı yok.'],
};

export const fields = {
  favourite: 'Favori',
  card: 'Kart',
  stockProduct: 'Stok ürünü',
  multiplier: 'Çarpan',
  seller: 'Buybox satıcı',
  buybox: 'Buybox fiyat',
  unitBuybox: 'Birim buybox',
  psf: 'PSF',
  min: 'Min',
  upper: 'Üst sınır',
  status: 'Durum',
  violation: 'Açık ihlal',
  commission: 'Komisyon',
  profit: 'Tahmini kâr',
  breakEven: '0 kâr fiyatı',
  sellers: 'Satıcı',
  last: 'Son bakış',
} as const;
export type Field = keyof typeof fields;
const status = {
  inBand: 'Aralıkta',
  belowMin: 'Min altında',
  aboveMax: 'Max üstünde',
  unknown: 'Bilinmiyor',
};
const money = (v: string | null | undefined) => (v == null ? '—' : formatMoney(BigInt(v)));
export function cardValue(key: Field, l: ListingRow['lanes'][number], row: ListingRow) {
  const c = l.detail;
  if (key === 'stockProduct') return row.unlinked ? '—' : row.name;
  if (row.unlinked && (key === 'multiplier' || key === 'status')) return '—';
  if (!c) return '—';
  const p = c.profit;
  switch (key) {
    case 'favourite':
      return c.isFavourite ? 'Favori' : 'Favori değil';
    case 'card':
      return (
        (/^https?:|^\d+$/.test(c.label) || c.label === c.productRef ? row.name : c.label) +
        ' · ' +
        l.market +
        (c.isActive ? '' : ' · duraklatıldı')
      );
    case 'multiplier':
      return '×' + l.multiplier;
    case 'seller':
      return c.buyboxSeller ?? '—';
    case 'buybox':
      return money(c.buyboxPrice) + (c.buyboxPriceSource === 'finalPrice' ? ' kuponlu' : '');
    case 'unitBuybox':
      return money(c.unitPrice);
    case 'psf':
      return money(c.referencePrice);
    case 'min':
      return money(c.minPrice);
    case 'upper':
      return money(c.upperBound) + (c.upperBoundIsReferencePrice ? ' PSF' : '');
    case 'status':
      return status[c.bandStatus];
    case 'violation':
      return c.openViolation ? formatDuration(Date.now() - c.openViolation.since) : '—';
    case 'commission':
      return p
        ? '%' +
            String(p.commissionRate).replace('.', ',') +
            (p.commissionSource === 'default' ? ' varsayılan' : '')
        : '—';
    case 'profit':
      return p
        ? money(p.profit) +
            ' · %' +
            p.profitPct.toFixed(1).replace('.', ',') +
            (BigInt(p.profit) < 0n ? ' · zararına' : '')
        : c.profitMissing
          ? PROFIT_MISSING[c.profitMissing][0]
          : '—';
    case 'breakEven':
      return money(p?.breakEvenPrice);
    case 'sellers':
      return formatNumber(c.sellerCount);
    case 'last':
      return c.lastScrapedAt == null ? 'hiç' : formatDateTime(c.lastScrapedAt);
  }
}
const percent = new Intl.NumberFormat('tr-TR', {
  style: 'percent',
  signDisplay: 'exceptZero',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const formatDeviation = (v: number | null) => (v == null ? '—' : percent.format(v));
export function values(row: ListingRow, id: string): string[] {
  switch (id) {
    case 'name':
      return [row.name, row.barcode ?? ''];
    case 'category':
      return [row.category ?? '', row.brand ?? ''];
    case 'stock':
      return [row.unitPrice, row.referencePrice, row.stock ?? '—'];
    case 'deviation':
      return row.lanes.map((l) => formatDeviation(l.deviation));
    case 'price':
      return row.lanes.map((l) => l.market + ' ' + l.price);
    case 'match':
      return row.lanes.map((l) => l.market + ' ' + (!row.unlinked && l.trackedId ? 'Eşleşti' : 'Eşleşmedi'));
    default:
      return Object.hasOwn(fields, id) ? row.lanes.map((l) => cardValue(id as Field, l, row)) : [];
  }
}
import { operators, textMatches, type Filters } from '@/components/native-table/filters';
export { operators, foldSearch, type Filters } from '@/components/native-table/filters';
export function readFilters(raw: string | undefined): Filters {
  const result: Filters = {};
  try {
    for (const [key, entry] of Object.entries(JSON.parse(raw || '{}'))) {
      if (
        !Object.hasOwn(fields, key) &&
        !['name', 'category', 'stock', 'price', 'match', 'deviation'].includes(key)
      )
        continue;
      const rule = typeof entry === 'string' ? { type: 'contains', filter: entry } : entry;
      if (!rule || typeof rule !== 'object' || !('type' in rule) || !('filter' in rule)) continue;
      const type = operators.find((op) => op === rule.type);
      if (type && typeof rule.filter === 'string' && rule.filter.trim())
        result[key] = { type, filter: rule.filter.trim() };
    }
  } catch {
    /* Malformed URL filters are ignored. */
  }
  return result;
}

export function matches(row: ListingRow, filters: Filters) {
  return Object.entries(filters).every(([id, rule]) => textMatches(values(row, id), rule));
}
