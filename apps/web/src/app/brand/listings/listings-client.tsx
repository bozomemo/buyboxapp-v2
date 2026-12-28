'use client';

/**
 * İlanlar (marka) — the cards the manager actually watches (doc 17 §4.1, doc 06 §12.6).
 *
 * A brand's catalogue is mostly noise: the product owner's example is 1,000 Trendyol cards of
 * which about 50 really sell. So this screen is not the catalogue — it is the cards that are
 * **linked to one of your products** or that you **starred**, and it is exactly the set
 * `SweepListedProducts` keeps fresh every half hour (doc 07 §7.5).
 *
 * The two halves of the set answer different questions and the grid says which is which. A
 * linked card has a PSF and is judged against its band; a starred card that is nobody's product
 * — a competitor's listing you want in view — has no band, and its band columns show _—_ rather
 * than a verdict it cannot have.
 *
 * Money is kuruş as decimal strings over the wire and `bigint` here; only `formatMoney` turns it
 * into text. The _birim buybox_ column is the one divided figure in the system and it is display
 * only — every verdict multiplies the threshold instead (doc 17 §2.2). (It was labelled _birim
 * fiyat_ until 2026-11-03, when _Birim Fiyat_ became the product's price to resellers.)
 *
 * The last three columns are the **reseller profit estimate** (doc 17 §8): what the buybox holder
 * plausibly earns, from the product's unit price and desi, the desi table and the commission
 * tariff. Reporting only. A row that cannot be estimated says which input is missing.
 */

import { Help } from '@/components/field-help';
import { NativeTable } from '@/components/native-table/native-table';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_PAGE_SIZE, Pagination, STICKY_HEAD, TableFrame } from '@/components/table';
import {
  Button,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  PageHeader,
  Section,
  Select,
  TextInput,
} from '@/components/ui';
import { formatDateTime, formatDuration, formatMoney, formatNumber } from '@/lib/format';
import { marketplaceProductUrl } from '@/lib/product-url';
import { useCan } from '@/lib/permissions';
import { labelOf, MARKETPLACE_LABELS } from '@/lib/labels';

type BandStatus = 'inBand' | 'belowMin' | 'aboveMax' | 'unknown';

interface Listing {
  id: string;
  marketplaceCode: string;
  productRef: string;
  productUrl: string | null;
  label: string;
  isActive: boolean;
  isFavourite: boolean;
  lastScrapedAt: number | null;
  sellerCount: number;
  buyboxSeller: string | null;
  buyboxPrice: string | null;
  buyboxPriceSource: 'finalPrice' | 'price' | null;
  unitPrice: string | null;
  brandProduct: { id: string; name: string; unitMultiplier: number; isPrimary: boolean } | null;
  referencePrice: string | null;
  minPrice: string | null;
  upperBound: string | null;
  upperBoundIsReferencePrice: boolean;
  bandStatus: BandStatus;
  /** Absent from a server older than 11.6. */
  openViolation?: { kind: 'belowMin' | 'aboveMax'; since: number } | null;
  profit: {
    commissionRate: number;
    /** Absent from a server older than 0.2.10: read as `tariff`. */
    commissionSource?: 'tariff' | 'default';
    commission: string;
    cargo: string;
    operation: string;
    fixedSaleFee: string;
    cost: string;
    profit: string;
    profitPct: number;
    breakEvenPrice: string | null;
  } | null;
  profitMissing: ProfitMissing | null;
}

type ProfitMissing =
  | 'noSettings'
  | 'noUnitPrice'
  | 'noDesi'
  | 'noDesiBand'
  | 'noTariff'
  | 'packCard'
  | 'priceOutsideTariff'
  | 'noBuyboxPrice';

/** Short cell text, then the sentence that says what to do about it. */
const PROFIT_MISSING: Record<ProfitMissing, readonly [string, string]> = {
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

function profitTitle(p: NonNullable<Listing['profit']>): string {
  return [
    `Komisyon %${String(p.commissionRate).replace('.', ',')}: ${formatMoney(BigInt(p.commission))}`,
    `Kargo: ${formatMoney(BigInt(p.cargo))}`,
    `Operasyon: ${formatMoney(BigInt(p.operation))}`,
    `Sabit satış bedeli: ${formatMoney(BigInt(p.fixedSaleFee))}`,
    `Birim fiyat: ${formatMoney(BigInt(p.cost))}`,
  ].join('\n');
}

const STATUS_LABELS: Record<BandStatus, string> = {
  inBand: 'Aralıkta',
  belowMin: 'Min altında',
  aboveMax: 'Max üstünde',
  unknown: 'Bilinmiyor',
};

/** In-band is deliberately quiet: only a breach earns colour, so a screenful of green is not noise. */
const STATUS_CLASS: Record<BandStatus, string> = {
  inBand: 'text-(--color-muted)',
  belowMin: 'text-(--color-danger) font-medium',
  aboveMax: 'text-(--color-warning) font-medium',
  unknown: 'text-(--color-muted)',
};

function money(value: string | null): string {
  return value === null ? '—' : formatMoney(BigInt(value));
}

/** The card's own name, or the stock product's when the card is still named by its link or code. */
function displayLabel(row: Listing): string {
  const placeholder = /^https?:\/\//i.test(row.label) || row.label === row.productRef || /^[0-9]+$/.test(row.label);
  return placeholder && row.brandProduct ? row.brandProduct.name : row.label;
}

export function BrandListingsClient() {
  const [rows, setRows] = useState<Listing[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [marketplace, setMarketplace] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  // Review 2026-11-25 O8: a refused favourite used to change nothing on screen and say nothing.
  const [actionError, setActionError] = useState<string | null>(null);
  const can = useCan();

  const params = useCallback(() => {
    const search = new URLSearchParams({
      limit: String(pageSize),
      offset: String(page * pageSize),
    });
    if (query.trim() !== '') search.set('text', query.trim());
    if (marketplace !== '') search.set('marketplaceCode', marketplace);
    return search;
  }, [page, pageSize, query, marketplace]);

  const load = useCallback(() => {
    setLoadError(null);
    fetch(`/api/brand/listings?${params().toString()}`)
      .then((r) => r.json())
      .then((data: { listings?: Listing[]; total?: number; error?: string }) => {
        if (data.error) {
          setLoadError(data.error);
          return;
        }
        setRows(data.listings ?? []);
        setTotal(data.total ?? 0);
      })
      .catch((error: unknown) => setLoadError(error instanceof Error ? error.message : 'İlanlar okunamadı.'));
  }, [params]);

  useEffect(load, [load]);

  async function toggleFavourite(row: Listing) {
    setBusy(row.id);
    setActionError(null);
    try {
      const res = await fetch('/api/tracked-products/favourite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id, isFavourite: !row.isFavourite }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setActionError(data.error ?? `Favori değiştirilemedi (HTTP ${res.status}).`);
        return;
      }
      load();
    } finally {
      setBusy(null);
    }
  }

  const breaches = (rows ?? []).filter(
    (row) => row.bandStatus === 'belowMin' || row.bandStatus === 'aboveMax',
  );
  // Review 2026-11-25 Y7: "unknown" is not "in band". Only linked cards have a band at all.
  const unknown = (rows ?? []).filter((row) => row.brandProduct != null && row.bandStatus === 'unknown');
  const known = (rows ?? []).filter((row) => row.brandProduct != null && row.bandStatus !== 'unknown');
  // Brand roadmap §6.7: the buybox holder selling under its own estimated cost.
  const atLoss = (rows ?? []).filter((row) => row.profit != null && BigInt(row.profit.profit) < 0n);

  return (
    <div className="space-y-4">
      <PageHeader
        title="İlanlar"
        breadcrumb={[{ label: 'Marka Denetimi' }, { label: 'İlanlar' }]}
        help="Ürünlerinizle eşleştirdiğiniz veya yıldızladığınız kartları gösterir. Fiyat durumu son taramaya aittir."
      />

      <Section
        id="brand-listings"
        title="Pazaryeri kartları"
        action={
          <a
            className="text-sm underline"
            href={`/api/brand/listings?${params().toString()}&format=csv`}
            download
          >
            Excel&apos;e aktar
          </a>
        }
      >
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Field label="İlan ara">
            <TextInput
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setQuery(text);
                  setPage(0);
                }
              }}
              placeholder="Kart adı ya da ürün kodu"
            />
          </Field>
          <Field label="Pazaryeri">
            <Select
              value={marketplace}
              onChange={(e) => {
                setMarketplace(e.target.value);
                setPage(0);
              }}
              options={[
                { value: '', label: 'Hepsi' },
                { value: 'trendyol', label: 'Trendyol' },
                { value: 'hepsiburada', label: 'Hepsiburada' },
              ]}
            />
          </Field>
          <Button
            variant="secondary"
            type="button"
            onClick={() => {
              setQuery(text);
              setPage(0);
            }}
          >
            Ara
          </Button>
        </div>

        {rows !== null && rows.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-(--color-border) bg-(--color-surface) px-3 py-2 text-sm tabular-nums">
            <span className="text-(--color-muted)">Bu sayfada</span>
            {known.length > 0 && <span><strong>{formatNumber(known.length - breaches.length)}</strong> sınırlar içinde</span>}
            {known.length > 0 && <span className={breaches.length ? 'text-(--color-warning)' : ''}><strong>{formatNumber(breaches.length)}</strong> sınır dışında</span>}
            {unknown.length > 0 && <span><strong>{formatNumber(unknown.length)}</strong> belirsiz<Help label="Belirsiz" text="Henüz tarama yok veya buybox fiyatı okunamadı." /></span>}
            {rows.length > known.length + unknown.length && <span>{formatNumber(rows.length - known.length - unknown.length)} eşleşmemiş</span>}
            {atLoss.length > 0 && <span className="text-(--color-danger)">{formatNumber(atLoss.length)} tahmini maliyetin altında</span>}
            <Link className="ml-auto text-(--color-link) hover:underline" href="/brand/profit">Kâr Ayarları →</Link>
          </div>
        )}

        {actionError && (
          <p role="alert" className="mb-2 text-sm text-(--color-danger)">
            {actionError}
          </p>
        )}

        {loadError ? (
          <ErrorState message={loadError} onRetry={load} />
        ) : rows === null ? (
          <LoadingState message="İlanlar yükleniyor…" skeletonRows={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            message={
              query.trim() === '' && marketplace === '' ? 'Henüz ilan yok.' : 'Bu filtreye uyan ilan yok.'
            }
            reason={
              query.trim() === '' && marketplace === ''
                ? 'Ürünler ekranından bir ürüne pazaryeri kartı bağlayın ya da Takip Edilen Ürünler ekranından bir kartı yıldızlayın.'
                : 'Aramayı ya da pazaryeri filtresini değiştirin.'
            }
          />
        ) : (
          <>
            <TableFrame maxHeight="none">
              <NativeTable gridId="listings-client-1" external>
                <thead className={STICKY_HEAD}>
                  <tr className="text-left whitespace-nowrap">
                    <th className="p-2" style={{width:82}} aria-label="Favori" />
                    <th className="min-w-56 p-2" style={{width:224}}>Kart</th>
                    <th className="min-w-48 p-2" style={{width:192}}>Stok ürünü</th>
                    <th className="p-2">Çarpan<Help label="Çarpan" text="Bir paketteki ürün adedi. Örneğin üçlü paket için 3 girin. Kartın fiyat sınırları bu sayı ile çarpılır." /></th>
                    <th className="min-w-32 p-2">Buybox satıcı</th>
                    <th className="p-2 text-right">Buybox fiyat<Help label="Buybox fiyat" text="Ürün sayfasında sepete eklerken öne çıkan teklifin fiyatı. En düşük fiyattan farklı olabilir." /></th>
                    <th className="p-2 text-right">Birim buybox<Help label="Birim buybox" text="Buybox fiyatının paketteki ürün adedine bölünmüş hâli. Alarm için birim sınır paket adediyle çarpılır." /></th>
                    <th className="p-2 text-right">PSF<Help label="PSF" text="Tavsiye edilen perakende satış fiyatı. Ürünün tek birimi için girilir." /></th>
                    <th className="p-2 text-right">Min</th>
                    <th className="p-2 text-right">Üst sınır</th>
                    <th className="p-2">Durum</th>
                    <th className="p-2">Açık ihlal<Help label="Açık ihlal" text="Fiyatın ne zamandır belirlediğiniz sınırların dışında kaldığını gösterir." /></th>
                    <th
                      className="p-2 text-right"
                     >Komisyon<Help label="Komisyon" text="Fiyata uygun tarife uygulanır. Tarife yoksa Kâr Ayarları içindeki varsayılan oran kullanılır." /></th>
                    <th
                      className="p-2 text-right"
                     >Tahmini kâr<Help label="Tahmini kâr" text="Satış fiyatından ürün maliyeti, komisyon, kargo, operasyon ve sabit bedel düşülür. Hücre üzerinde ayrıntıları görebilirsiniz." /></th>
                    <th className="p-2 text-right">0 kâr fiyatı<Help label="0 kâr fiyatı" text="Satış gelirinin tahmini maliyeti karşıladığı en düşük fiyat." /></th>
                    <th className="p-2 text-right">Satıcı</th>
                    <th className="p-2">Son kontrol</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-t border-(--color-border)">
                      <td className="p-2">
                        {/* kit-exempt: favourite star toggle, a pressed icon state the kit has no control for */}
                        <button
                          type="button"
                          disabled={busy === row.id || !can('catalogue.manage')}
                          onClick={() => void toggleFavourite(row)}
                          aria-label={row.isFavourite ? 'Favoriden çıkar' : 'Favorile'}
                          title={row.isFavourite ? 'Favoriden çıkar' : 'Favorile'}
                          className={row.isFavourite ? 'text-(--color-accent)' : 'text-(--color-muted)'}
                        >
                          {row.isFavourite ? '★' : '☆'}
                        </button>
                      </td>
                      <td className="p-2">
                        {/* A card added by pasting its link carries the link as its label until
                            renamed; the stock product's name says more (review 2026-11-25). */}
                        <span title={row.label}>{displayLabel(row)}</span>
                        {(() => {
                          const pageUrl = marketplaceProductUrl(row.marketplaceCode, row.productUrl);
                          return pageUrl ? (
                            <a
                              href={pageUrl}
                              target="_blank"
                              rel="noreferrer"
                              title="Pazaryerindeki ürün sayfası"
                              className="ml-1 text-(--color-muted) hover:text-(--color-accent)"
                            >
                              ↗
                            </a>
                          ) : null;
                        })()}
                        <span className="ml-2 text-xs text-(--color-muted)">{labelOf(MARKETPLACE_LABELS, row.marketplaceCode)}</span>
                        {!row.isActive && (
                          <span className="ml-2 text-xs text-(--color-muted)">· duraklatıldı</span>
                        )}
                      </td>
                      <td className="p-2">
                        {row.brandProduct ? (
                          <Link className="underline" href={`/brand/products/${row.brandProduct.id}`}>
                            {row.brandProduct.name}
                          </Link>
                        ) : (
                          // A starred card that is nobody's product. Said plainly, because it is
                          // why the band columns beside it are empty.
                          <span className="text-xs text-(--color-muted)">Bağlı değil (favori)</span>
                        )}
                      </td>
                      <td className="p-2 tabular-nums">
                        {row.brandProduct ? `×${row.brandProduct.unitMultiplier}` : '—'}
                      </td>
                      <td className="p-2">{row.buyboxSeller ?? '—'}</td>
                      <td className="p-2 text-right tabular-nums">
                        {money(row.buyboxPrice)}
                        {/* Which field was judged: a coupon price and a list price are different
                            facts, and the band is about what the customer pays (doc 17 §5.1). */}
                        {row.buyboxPriceSource === 'finalPrice' && (
                          <span className="ml-1 text-xs text-(--color-muted)" title="Kupon sonrası fiyat">
                            kuponlu
                          </span>
                        )}
                      </td>
                      <td className="p-2 text-right tabular-nums">{money(row.unitPrice)}</td>
                      <td className="p-2 text-right tabular-nums">{money(row.referencePrice)}</td>
                      <td className="p-2 text-right tabular-nums">{money(row.minPrice)}</td>
                      <td className="p-2 text-right tabular-nums">
                        {money(row.upperBound)}
                        {row.upperBoundIsReferencePrice && row.upperBound !== null && (
                          <span
                            className="ml-1 text-xs text-(--color-muted)"
                            title="Max girilmemiş, üst sınır PSF"
                          >
                            PSF
                          </span>
                        )}
                      </td>
                      <td className={`p-2 ${STATUS_CLASS[row.bandStatus]}`}>
                        {row.brandProduct ? STATUS_LABELS[row.bandStatus] : '—'}
                      </td>
                      <td className="p-2 text-xs">
                        {row.openViolation == null ? (
                          <span className="text-(--color-muted)">—</span>
                        ) : (
                          <Link
                            className="underline"
                            href="/brand/alerts"
                            title={`${STATUS_LABELS[row.openViolation.kind]} · ${formatDateTime(row.openViolation.since)} tarihinden beri`}
                          >
                            {formatDuration(Date.now() - row.openViolation.since)}
                          </Link>
                        )}
                      </td>
                      {row.profit ? (
                        <>
                          <td className="p-2 text-right tabular-nums">
                            %{String(row.profit.commissionRate).replace('.', ',')}
                            {row.profit.commissionSource === 'default' && (
                              <span
                                className="ml-1 text-xs text-(--color-muted)"
                                title="Bu ürün için geçerli bir komisyon tarifesi yok; Kâr Ayarları’ndaki varsayılan komisyon kullanıldı."
                              >
                                varsayılan
                              </span>
                            )}
                          </td>
                          <td
                            className={`p-2 text-right tabular-nums font-medium ${BigInt(row.profit.profit) < 0n ? 'text-(--color-danger)' : BigInt(row.profit.profit) > 0n ? 'text-(--color-success)' : ''}`}
                            title={profitTitle(row.profit)}
                          >
                            {money(row.profit.profit)}
                            <span className="ml-1 text-xs">
                              %{row.profit.profitPct.toFixed(1).replace('.', ',')}
                            </span>
                            {BigInt(row.profit.profit) < 0n && (
                              <span
                                className="ml-1 rounded bg-(--color-danger-bg) px-1 text-xs text-(--color-danger)"
                                title="Buybox satıcısı tahmini maliyetinin altında satıyor. Olası nedenler: malı başka bir kaynaktan buluyor (gri piyasa), stok eritiyor ya da tahmin girdileri (birim fiyat, desi, tarife) yanlış."
                              >
                                zararına
                              </span>
                            )}
                          </td>
                          <td className="p-2 text-right tabular-nums">{money(row.profit.breakEvenPrice)}</td>
                        </>
                      ) : (
                        <td
                          colSpan={3}
                          className="p-2 text-right text-xs text-(--color-muted)"
                          title={row.profitMissing ? PROFIT_MISSING[row.profitMissing][1] : undefined}
                        >
                          {row.profitMissing ? PROFIT_MISSING[row.profitMissing][0] : '—'}
                        </td>
                      )}
                      <td className="p-2 text-right tabular-nums">{formatNumber(row.sellerCount)}</td>
                      <td className="p-2 text-xs text-(--color-muted)">
                        {row.lastScrapedAt === null ? 'hiç' : formatDateTime(row.lastScrapedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </NativeTable>
            </TableFrame>
            <Pagination
              state={{
                page,
                pageSize,
                total,
                setPage,
                setPageSize: (size) => {
                  setPageSize(size);
                  setPage(0);
                },
              }}
              label="ilan"
            />
          </>
        )}
      </Section>
    </div>
  );
}
