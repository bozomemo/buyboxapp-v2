'use client';
import { NativeTable } from '@/components/native-table/native-table';

import { useEffect, useState } from 'react';
import { Pagination, STICKY_HEAD, TableFrame, usePagedRows } from '@/components/table';
import { Download, Search } from '@/components/icon';
import { Ago, Button, ErrorState, LoadingState, PageHeader, SegmentedFilter, TextInput } from '@/components/ui';
import { downloadCsv } from '@/lib/csv';
import { formatDateTime, formatDuration, formatMoney, formatNumber, formatPercent } from '@/lib/format';
import { CoverageBadge, type Coverage } from './coverage-badge';
import { labelOf, MARKETPLACE_LABELS } from '@/lib/labels';

interface ListingOption {
  id: string;
  productName: string;
  marketplaceCode: string;
  marketplaceListingId: string;
  baseStockCode: string | null;
}

interface Report {
  filters: { sinceMs: number; untilMs: number };
  truncated: { observations: boolean; scrapeRuns: boolean };
  priceTimeline: {
    buybox: { observedAt: number; buyboxPrice: string | null; rank: number | null }[];
    ourChanges: { at: number; oldPrice: string; newPrice: string }[];
  } | null;
  sellerPresence: {
    listingId: string;
    productName: string;
    marketplaceListingId: string;
    sellerRef: string | null;
    sellerName: string;
    firstSeen: number;
    lastSeen: number;
    observationCount: number;
  }[];
  buyboxShare: { sellerRef: string | null; sellerName: string; count: number; sharePct: number }[];
  timeWeightedBuyboxShare: {
    sellerRef: string | null;
    sellerName: string;
    heldMs: number;
    sharePct: number;
  }[];
  uncoveredMs: number;
  coverage: Coverage;
  sellerProfile: {
    sellerName: string;
    listingCount: number;
    observationCount: number;
    avgRank: number | null;
    promotionCount: number;
    firstSeen: number;
    lastSeen: number;
  } | null;
  observationCoverage: { date: string; ok: number; parseFailed: number; fetchFailed: number }[];
}

function daysAgo(n: number): number {
  return Date.now() - n * 24 * 60 * 60 * 1000;
}

/** Stable identity for "the report has not arrived yet", shared by every table on the screen. */
const NO_ROWS: never[] = [];

/**
 * No `useColumnPrefs` on this screen's tables (sweep report §2.4, considered deliberately, not an
 * oversight): it carries six small analytics tables (price timeline, seller presence, buybox
 * share plain and time-weighted, a seller profile, scrape coverage), each three to five columns,
 * each already scoped to one listing or seller by the filters above it. None is a wide operator
 * grid an operator scans and re-shapes; each is closer to a report figure than a table.
 */
export function CompetitorsClient() {
  const [sinceMs, setSinceMs] = useState(daysAgo(30));
  const [untilMs, setUntilMs] = useState(Date.now());
  const [marketplaceCode, setMarketplaceCode] = useState('');
  const [baseStockCode, setBaseStockCode] = useState('');
  const [sellerRef, setSellerRef] = useState('');
  const [listingQuery, setListingQuery] = useState('');
  const [listingOptions, setListingOptions] = useState<ListingOption[]>([]);
  const [listingId, setListingId] = useState('');
  const [listingLabel, setListingLabel] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  /** The primary load's own failure, kept apart from `report` (doc 15 §3.2) so a failed refetch
   * over an already-loaded report reads as "stale, refresh failed" rather than wiping the screen. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Every table here is paged against the same filter set, so they share one reset key: changing
  // the window or the product starts all of them at page 1.
  const filterKey = [sinceMs, untilMs, marketplaceCode, baseStockCode, sellerRef, listingId].join('|');
  const pagedTimeline = usePagedRows(report?.priceTimeline?.buybox ?? NO_ROWS, { resetKey: filterKey });
  const pagedPresence = usePagedRows(report?.sellerPresence ?? NO_ROWS, { resetKey: filterKey });
  const pagedTimeShare = usePagedRows(report?.timeWeightedBuyboxShare ?? NO_ROWS, {
    pageSize: 25,
    resetKey: filterKey,
  });
  const pagedCountShare = usePagedRows(report?.buyboxShare ?? NO_ROWS, {
    pageSize: 25,
    resetKey: filterKey,
  });
  const pagedCoverage = usePagedRows(report?.observationCoverage ?? NO_ROWS, {
    pageSize: 25,
    resetKey: filterKey,
  });

  useEffect(() => {
    const term = listingQuery.trim();
    if (!term) {
      setListingOptions([]);
      return;
    }
    const handle = setTimeout(() => {
      fetch(`/api/competitors/listings?text=${encodeURIComponent(term)}`)
        // An error response carries no `rows`; keep `undefined` out of state (see /events).
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { rows?: ListingOption[] } | null) =>
          setListingOptions(Array.isArray(d?.rows) ? d.rows : []),
        )
        .catch(() => setListingOptions([]));
    }, 250);
    return () => clearTimeout(handle);
  }, [listingQuery]);

  function load() {
    setLoading(true);
    const params = new URLSearchParams();
    params.set('sinceMs', String(sinceMs));
    params.set('untilMs', String(untilMs));
    if (marketplaceCode) params.set('marketplaceCode', marketplaceCode);
    if (baseStockCode) params.set('baseStockCode', baseStockCode);
    if (sellerRef) params.set('sellerRef', sellerRef);
    if (listingId) params.set('listingId', listingId);
    fetch(`/api/competitors?${params.toString()}`)
      .then((r) =>
        r.ok ? r.json() : Promise.reject(new Error(`Rakip geçmişi yüklenemedi (HTTP ${r.status}).`)),
      )
      .then((d: Report) => {
        setReport(d);
        setLoadError(null);
      })
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }

  useEffect(load, [sinceMs, untilMs, marketplaceCode, baseStockCode, sellerRef, listingId]);

  // The primary load's six-state handling (doc 15 §3.2): a failed first load is retryable and
  // never shares a line with the loading state; a first load in flight says so on its own.
  if (!report && loadError) {
    return (
      <div className="space-y-4">
        <ErrorState message={loadError} onRetry={load} />
      </div>
    );
  }
  if (!report) {
    return (
      <div className="space-y-4">
        <LoadingState message="Rakip geçmişi yükleniyor…" skeletonRows={3} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Rakip Geçmişi"
        breadcrumb={[{ label: 'Satış' }, { label: 'Rakip Geçmişi' }]}
        description="Seçilen pazaryeri, ürün ve satıcı için buybox geçmişini, satıcı giriş/çıkışlarını ve tarama kapsamını gösterir."
      />

      {/* A later filter change failed but the previous report is still on screen — say so rather
          than letting it silently go stale (§3.2 "Stale"). */}
      {loadError && (
        <p
          role="alert"
          className="rounded border border-(--color-warning-border) bg-(--color-warning-bg) px-3 py-2 text-sm"
        >
          Son yenileme başarısız oldu ({loadError}). Aşağıdaki veriler artık güncel olmayabilir.
        </p>
      )}
      {loading && !loadError && (
        <p aria-live="polite" className="text-xs text-(--color-muted)">
          Güncelleniyor…
        </p>
      )}

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-(--color-border) bg-(--color-surface) p-4 shadow-(--shadow-card)">
        <label className="flex flex-col gap-1 text-xs">
          Başlangıç
          <TextInput
            type="date"
            value={new Date(sinceMs).toISOString().slice(0, 10)}
            onChange={(e) => setSinceMs(new Date(e.target.value).getTime())}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          Bitiş
          <TextInput
            type="date"
            value={new Date(untilMs).toISOString().slice(0, 10)}
            onChange={(e) => setUntilMs(new Date(e.target.value).getTime())}
          />
        </label>
        <div className="flex flex-col gap-1 text-xs">
          Pazaryeri
          <SegmentedFilter
            label="Pazaryeri"
            value={marketplaceCode}
            onChange={setMarketplaceCode}
            options={[
              { value: '', label: 'Tümü' },
              { value: 'trendyol', label: 'Trendyol' },
              { value: 'hepsiburada', label: 'Hepsiburada' },
            ]}
          />
        </div>
        <label className="flex flex-col gap-1 text-xs">
          Stok Kodu
          <TextInput value={baseStockCode} onChange={(e) => setBaseStockCode(e.target.value)} className="w-32" />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          Satıcı kodu
          <TextInput value={sellerRef} onChange={(e) => setSellerRef(e.target.value)} className="w-32" />
        </label>
        <label className="relative flex flex-col gap-1 text-xs">
          İlan (fiyat zaman çizelgesi için)
          <TextInput
            icon={Search}
            value={listingLabel || listingQuery}
            onChange={(e) => {
              setListingLabel('');
              setListingId('');
              setListingQuery(e.target.value);
            }}
            placeholder="Ürün adı ara…"
            className="w-56"
          />
          {listingOptions.length > 0 && !listingId && (
            <ul className="absolute top-full z-10 mt-1 max-h-48 w-56 overflow-y-auto rounded border border-(--color-border) bg-(--color-surface) shadow">
              {listingOptions.map((o) => (
                <li key={o.id}>
                  {/* kit-exempt: combobox option in the listing lookup's result list */}
                  <button
                    type="button"
                    className="block w-full px-2 py-1 text-left text-xs hover:bg-(--color-hover)"
                    onClick={() => {
                      setListingId(o.id);
                      setListingLabel(o.productName);
                      setListingOptions([]);
                    }}
                  >
                    {o.productName} ({labelOf(MARKETPLACE_LABELS, o.marketplaceCode)})
                  </button>
                </li>
              ))}
            </ul>
          )}
        </label>
        {listingId && (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={() => {
              setListingId('');
              setListingLabel('');
              setListingQuery('');
            }}
          >
            İlan Filtresini Kaldır
          </Button>
        )}
      </div>

      {report?.truncated.observations && (
        <p className="rounded border border-(--color-warning) bg-(--color-warning-bg) p-2 text-xs">
          Gözlem sayısı 20.000 sınırını aştı — sonuçlar kesildi. Tarih aralığını daraltın.
        </p>
      )}

      {report?.priceTimeline && (
        <section
          className="rounded-xl border border-(--color-border) bg-(--color-surface) p-5 shadow-(--shadow-card)"
          aria-labelledby="price-timeline-heading"
        >
          <div className="mb-2 flex items-center justify-between">
            <h2 id="price-timeline-heading" className="text-[15px] font-semibold">
              Fiyat Zaman Çizelgesi
            </h2>
            <Button
              variant="secondary"
              size="sm"
              icon={Download}
              type="button"
              onClick={() => downloadCsv('fiyat-zaman-cizelgesi.csv', report.priceTimeline!.buybox)}
            >
              CSV İndir
            </Button>
          </div>
          <TableFrame maxHeight="50vh">
            <NativeTable gridId="competitors-client-table-1" className="w-full text-xs" pagination={pagedTimeline}>
              <thead className={`${STICKY_HEAD} text-left uppercase text-(--color-muted)`}>
                <tr>
                  <th className="px-2 py-1">Zaman</th>
                  <th className="px-2 py-1">Buybox Fiyatı</th>
                  <th className="px-2 py-1">Sıra</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--color-border)">
                {pagedTimeline.allRows.map((h, i) => (
                  <tr key={i}>
                    <td className="px-2 py-1">{formatDateTime(h.observedAt)}</td>
                    <td className="px-2 py-1">{formatMoney(h.buyboxPrice ? BigInt(h.buyboxPrice) : null)}</td>
                    <td className="px-2 py-1">{h.rank ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </NativeTable>
          </TableFrame>
          <div className="mt-2">
            <Pagination state={pagedTimeline} label="gözlem" />
          </div>
          {report.priceTimeline.ourChanges.length > 0 && (
            <p className="mt-2 text-xs text-(--color-muted)">
              Fiyat değişikliklerimiz:{' '}
              {report.priceTimeline.ourChanges.map((c, i) => (
                <span key={i} className="mr-2">
                  {formatDateTime(c.at)} {formatMoney(BigInt(c.oldPrice))}→{formatMoney(BigInt(c.newPrice))}
                </span>
              ))}
            </p>
          )}
        </section>
      )}

      {report && <CoverageBadge coverage={report.coverage} sinceMs={report.filters.sinceMs} />}

      <section
        className="rounded-xl border border-(--color-border) bg-(--color-surface) p-5 shadow-(--shadow-card)"
        aria-labelledby="seller-presence-heading"
      >
        <div className="mb-2 flex items-center justify-between">
          <h2 id="seller-presence-heading" className="text-[15px] font-semibold">
            Satıcı Varlığı (Giriş/Çıkış)
          </h2>
          <Button
            variant="secondary"
            size="sm"
            icon={Download}
            type="button"
            onClick={() => report && downloadCsv('satici-varligi.csv', report.sellerPresence)}
          >
            CSV İndir
          </Button>
        </div>
        <TableFrame maxHeight="50vh">
          <NativeTable gridId="competitors-client-table-2" className="w-full text-xs" pagination={pagedPresence}>
            <thead className={`${STICKY_HEAD} text-left uppercase text-(--color-muted)`}>
              <tr>
                <th className="px-2 py-1">Ürün</th>
                <th className="px-2 py-1">Satıcı</th>
                <th className="px-2 py-1">İlk Görülme (≥)</th>
                <th className="px-2 py-1">Son Görülme</th>
                <th className="px-2 py-1">Gözlem</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-(--color-border)">
              {pagedPresence.allRows.map((p, i) => (
                <tr key={i}>
                  <td className="px-2 py-1">{p.productName}</td>
                  <td className="px-2 py-1">{p.sellerName}</td>
                  <td className="px-2 py-1">
                    <Ago at={p.firstSeen} />
                  </td>
                  <td className="px-2 py-1">
                    <Ago at={p.lastSeen} />
                  </td>
                  <td className="px-2 py-1">{formatNumber(p.observationCount)}</td>
                </tr>
              ))}
              {(report?.sellerPresence.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={5} className="px-2 py-4 text-center text-(--color-muted)">
                    Filtreyle eşleşen kayıt yok.
                  </td>
                </tr>
              )}
            </tbody>
          </NativeTable>
        </TableFrame>
        <div className="mt-2">
          <Pagination state={pagedPresence} label="satıcı-ürün kaydı" />
        </div>
      </section>

      <section className="rounded-xl border border-(--color-border) bg-(--color-surface) p-5 shadow-(--shadow-card)" aria-labelledby="buybox-share-heading">
        <div className="mb-2 flex items-center justify-between">
          <h2 id="buybox-share-heading" className="text-[15px] font-semibold">
            Buybox Payı
          </h2>
          <Button
            variant="secondary"
            size="sm"
            icon={Download}
            type="button"
            onClick={() =>
              report &&
              downloadCsv('buybox-payi.csv', listingId ? report.timeWeightedBuyboxShare : report.buyboxShare)
            }
          >
            CSV İndir
          </Button>
        </div>
        {listingId ? (
          <>
            <p className="mb-2 text-xs text-(--color-muted)">
              Zaman ağırlıklı: her gözlem, bir sonraki gözleme kadar geçen süre kadar sayılır. Tarama
              yapılmayan boşluklar paydaya <strong>dahil edilmez</strong> — o aralıkta buybox&apos;ı kimin
              tuttuğunu bilmiyoruz.
            </p>
            <TableFrame maxHeight="50vh">
              <NativeTable gridId="competitors-client-table-3" className="w-full text-xs" pagination={pagedTimeShare}>
                <thead className={`${STICKY_HEAD} text-left uppercase text-(--color-muted)`}>
                  <tr>
                    <th className="px-2 py-1">Satıcı</th>
                    <th className="px-2 py-1">Tuttuğu Süre</th>
                    <th className="px-2 py-1">Pay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-(--color-border)">
                  {pagedTimeShare.allRows.map((s, i) => (
                    <tr key={i}>
                      <td className="px-2 py-1">{s.sellerName}</td>
                      <td className="px-2 py-1">{formatDuration(s.heldMs)}</td>
                      <td className="px-2 py-1">{formatPercent(s.sharePct)}</td>
                    </tr>
                  ))}
                </tbody>
              </NativeTable>
            </TableFrame>
            <div className="mt-2">
              <Pagination state={pagedTimeShare} label="satıcı" />
            </div>
            {report && report.uncoveredMs > 0 && (
              <p className="mt-2 text-xs text-(--color-muted)">
                Bu dönemin <strong>{formatDuration(report.uncoveredMs)}</strong> kadarında hiç gözlem yok;
                yukarıdaki yüzdeler yalnızca gözlenen süreye aittir.
              </p>
            )}
          </>
        ) : (
          <>
            <p className="mb-2 text-xs text-(--color-muted)">
              Bu tabloda her satıcının kaç <em>gözlemde</em> buybox&apos;ta olduğu sayılır, ne kadar{' '}
              <em>süre</em> tuttuğu değil. Süreye göre pay için tek bir ilan seçin.
            </p>
            <TableFrame maxHeight="50vh">
              <NativeTable gridId="competitors-client-table-4" className="w-full text-xs" pagination={pagedCountShare}>
                <thead className={`${STICKY_HEAD} text-left uppercase text-(--color-muted)`}>
                  <tr>
                    <th className="px-2 py-1">Satıcı</th>
                    <th className="px-2 py-1">Buybox Anı</th>
                    <th className="px-2 py-1">Pay</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-(--color-border)">
                  {pagedCountShare.allRows.map((s, i) => (
                    <tr key={i}>
                      <td className="px-2 py-1">{s.sellerName}</td>
                      <td className="px-2 py-1">{formatNumber(s.count)}</td>
                      <td className="px-2 py-1">{formatPercent(s.sharePct)}</td>
                    </tr>
                  ))}
                </tbody>
              </NativeTable>
            </TableFrame>
            <div className="mt-2">
              <Pagination state={pagedCountShare} label="satıcı" />
            </div>
          </>
        )}
      </section>

      {report?.sellerProfile && (
        <section
          className="rounded-xl border border-(--color-border) bg-(--color-surface) p-5 shadow-(--shadow-card)"
          aria-labelledby="seller-profile-heading"
        >
          <h2 id="seller-profile-heading" className="mb-2 text-[15px] font-semibold">
            Satıcı Profili — {report.sellerProfile.sellerName}
          </h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div>
              <div className="text-xs text-(--color-muted)">Görüldüğü Ürün</div>
              <div className="text-lg">{formatNumber(report.sellerProfile.listingCount)}</div>
            </div>
            <div>
              <div className="text-xs text-(--color-muted)">Ortalama Sıra</div>
              <div className="text-lg">{report.sellerProfile.avgRank?.toFixed(2) ?? '—'}</div>
            </div>
            <div>
              <div className="text-xs text-(--color-muted)">Kampanyalı Gözlem</div>
              <div className="text-lg">{formatNumber(report.sellerProfile.promotionCount)}</div>
            </div>
            <div>
              <div className="text-xs text-(--color-muted)">Aktiflik</div>
              <div className="text-sm">
                <Ago at={report.sellerProfile.firstSeen} /> – <Ago at={report.sellerProfile.lastSeen} />
              </div>
            </div>
          </div>
        </section>
      )}

      <section
        className="rounded-xl border border-(--color-border) bg-(--color-surface) p-5 shadow-(--shadow-card)"
        aria-labelledby="observation-coverage-heading"
      >
        <div className="mb-2 flex items-center justify-between">
          <h2 id="observation-coverage-heading" className="text-[15px] font-semibold">
            Gözlem Kapsamı
          </h2>
          <Button
            variant="secondary"
            size="sm"
            icon={Download}
            type="button"
            onClick={() => report && downloadCsv('gozlem-kapsami.csv', report.observationCoverage)}
          >
            CSV İndir
          </Button>
        </div>
        <TableFrame maxHeight="50vh">
          <NativeTable gridId="competitors-client-table-5" className="w-full text-xs" pagination={pagedCoverage}>
            <thead className={`${STICKY_HEAD} text-left uppercase text-(--color-muted)`}>
              <tr>
                <th className="px-2 py-1">Tarih</th>
                <th className="px-2 py-1">Başarılı</th>
                <th className="px-2 py-1">Ayrıştırma Hatası</th>
                <th className="px-2 py-1">Getirme Hatası</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-(--color-border)">
              {pagedCoverage.allRows.map((c) => (
                <tr key={c.date}>
                  <td className="px-2 py-1">{c.date}</td>
                  <td className="px-2 py-1">{formatNumber(c.ok)}</td>
                  <td className="px-2 py-1">
                    {c.parseFailed > 0 ? (
                      <span className="row-warning">{formatNumber(c.parseFailed)}</span>
                    ) : (
                      0
                    )}
                  </td>
                  <td className="px-2 py-1">
                    {c.fetchFailed > 0 ? (
                      <span className="row-danger">{formatNumber(c.fetchFailed)}</span>
                    ) : (
                      0
                    )}
                  </td>
                </tr>
              ))}
              {(report?.observationCoverage.length ?? 0) === 0 && (
                <tr>
                  <td colSpan={4} className="px-2 py-4 text-center text-(--color-muted)">
                    Seçilen aralıkta tarama kaydı yok.
                  </td>
                </tr>
              )}
            </tbody>
          </NativeTable>
        </TableFrame>
        <div className="mt-2">
          <Pagination state={pagedCoverage} label="gün" />
        </div>
      </section>
    </div>
  );
}
