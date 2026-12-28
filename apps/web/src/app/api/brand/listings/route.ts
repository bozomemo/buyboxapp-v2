/**
 * İlanlar (`/brand/listings`) — the cards the brand manager actually watches (doc 17 §4.1).
 *
 * A card is here when it is **linked to a brand product** or **marked favourite**, which is the
 * same predicate `SweepListedProducts` walks (doc 07 §7.5): the screen lists exactly the rows
 * that lane keeps fresh, so "son bakış" on a row and the İlanlar pass on the Jobs screen are
 * talking about the same work.
 *
 * Why this is not just `/api/tracked-products?listedOnly=true`: that screen answers "who sells
 * this product?" over a whole catalogue, and its columns are the market's (rating, spread,
 * period band). This one answers "is the buybox inside my band?", so every row carries the band
 * its brand product states, the card's multiplier, and the verdict — and a favourite with no
 * link carries none of them, deliberately, because it has no PSF to be judged against.
 *
 * Paged for the same reason as its sibling: İlanlar is small by design, but nothing enforces
 * that, and a favourite star is one click.
 */
import { NextResponse } from 'next/server';
import { type BandEvaluation } from '@buybox/core';
import { trackedProductsRepo } from '@buybox/db';
import { getAppDb } from '@/lib/server/db';
import { cardReport } from '@/app/brand/listings/card-report';
import { pageLimit, pageOffset } from '@/lib/pagination';
import { withPermission } from '@/lib/server/auth/guard';

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
/** An export is a bounded convenience, not a dump — the same cap `/api/tracked-products` uses. */
const CSV_EXPORT_LIMIT = 5000;

const SORTS = ['label', 'ratingCount', 'categoryName', 'lastSweptAt', 'addedAt'] as const;
type Sort = (typeof SORTS)[number];

function optionalString(params: URLSearchParams, key: string): string | undefined {
  const raw = params.get(key);
  return raw === null || raw.trim() === '' ? undefined : raw.trim();
}

function csvEscape(v: unknown): string {
  return `"${String(v ?? '').replace(/"/g, '""')}"`;
}

/** Kuruş bigint → the `1234,56` a Turkish spreadsheet reads as a number. */
function csvMoney(value: bigint | null): string {
  if (value === null) return '';
  const negative = value < 0n;
  const abs = negative ? -value : value;
  return `${negative ? '-' : ''}${abs / 100n},${String(abs % 100n).padStart(2, '0')}`;
}

const STATUS_LABELS: Record<BandEvaluation['status'], string> = {
  inBand: 'Aralıkta',
  belowMin: 'Min altında',
  aboveMax: 'Max üstünde',
  unknown: 'Bilinmiyor',
};

async function getHandler(request: Request) {
  const params = new URL(request.url).searchParams;
  if (params.get('format') === 'xlsx') {
    const { downloadListings } = await import('./listing-workbook');
    return downloadListings(params, CSV_EXPORT_LIMIT);
  }
  const appDb = getAppDb();

  const rawSort = params.get('sort');
  const sort: Sort = SORTS.includes(rawSort as Sort) ? (rawSort as Sort) : 'label';
  const isCsv = params.get('format') === 'csv';
  const limit = isCsv ? CSV_EXPORT_LIMIT : pageLimit(params.get('limit'), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  const offset = isCsv ? 0 : pageOffset(params.get('offset'));

  const { rows, total } = await trackedProductsRepo.queryTrackedProducts(appDb, {
    listedOnly: true,
    marketplaceCode: optionalString(params, 'marketplaceCode'),
    text: optionalString(params, 'text'),
    isActive:
      params.get('isActive') === 'false' ? false : params.get('isActive') === 'true' ? true : undefined,
    sort,
    sortDir: params.get('sortDir') === 'desc' ? 'desc' : 'asc',
    limit,
    offset,
  });

  const listings = await cardReport(appDb, rows);

  if (isCsv) {
    const headers = [
      'Pazaryeri',
      'Kart',
      'Ürün Kodu',
      'Stok Ürünü',
      'Çarpan',
      'Buybox Satıcı',
      'Buybox Fiyat',
      'Birim Buybox',
      'PSF',
      'Min',
      'Üst Sınır',
      'Bant Durumu',
      'Açık İhlal Başlangıcı',
      'Satıcı Sayısı',
      'Son Bakış',
      'Komisyon %',
      'Komisyon Kaynağı',
      'Tahmini Kâr',
      'Kâr %',
      '0 Kâr Fiyatı',
      'Zararına',
    ];
    const lines = [headers.map(csvEscape).join(';')];
    for (const row of listings) {
      lines.push(
        [
          row.marketplaceCode,
          row.label,
          row.productRef,
          row.brandProduct?.name ?? '',
          row.brandProduct ? `x${row.brandProduct.unitMultiplier}` : '',
          row.buyboxSeller ?? '',
          csvMoney(row.buyboxPrice === null ? null : BigInt(row.buyboxPrice)),
          csvMoney(row.unitPrice === null ? null : BigInt(row.unitPrice)),
          csvMoney(row.referencePrice === null ? null : BigInt(row.referencePrice)),
          csvMoney(row.minPrice === null ? null : BigInt(row.minPrice)),
          csvMoney(row.upperBound === null ? null : BigInt(row.upperBound)),
          row.brandProduct ? STATUS_LABELS[row.bandStatus] : '',
          row.openViolation === null ? '' : new Date(row.openViolation.since).toISOString(),
          row.sellerCount,
          row.lastScrapedAt === null ? '' : new Date(row.lastScrapedAt).toISOString(),
          row.profit ? String(row.profit.commissionRate).replace('.', ',') : '',
          row.profit ? (row.profit.commissionSource === 'default' ? 'Varsayılan' : 'Tarife') : '',
          csvMoney(row.profit ? BigInt(row.profit.profit) : null),
          row.profit ? row.profit.profitPct.toFixed(1).replace('.', ',') : '',
          csvMoney(row.profit?.breakEvenPrice ? BigInt(row.profit.breakEvenPrice) : null),
          // Brand roadmap §6.7: the buybox holder selling under its estimated cost.
          row.profit === null ? '' : BigInt(row.profit.profit) < 0n ? 'Evet' : 'Hayır',
        ]
          .map(csvEscape)
          .join(';'),
      );
    }
    // BOM so Excel on Windows reads the Turkish characters as UTF-8 rather than guessing.
    return new NextResponse('\uFEFF' + lines.join('\n'), {
      headers: {
        'Content-Type': 'text/csv;charset=utf-8',
        'Content-Disposition': 'attachment; filename="ilanlar.csv"',
      },
    });
  }

  return NextResponse.json({ total, limit, offset, listings });
}

export const GET = withPermission('view', getHandler);
