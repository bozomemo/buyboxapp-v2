'use client';
import { NativeTable } from '@/components/native-table/native-table';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  type ColumnDef,
  ColumnMenu,
  Pagination,
  resizableTableStyle,
  ResizableTh,
  STICKY_HEAD,
  TableFrame,
  useColumnPrefs,
  usePagedRows,
} from '@/components/table';
import { Download } from '@/components/icon';
import { Button, ErrorState, LoadingState, PageHeader, SegmentedFilter } from '@/components/ui';
import { downloadCsv } from '@/lib/csv';
import {
  formatDateTime,
  formatMoneyRange,
  formatNumber,
  formatPercent,
  kurusToDecimal,
} from '@/lib/format';
import { CoverageBadge } from '../coverage-badge';
import { labelOf, MARKETPLACE_LABELS } from '@/lib/labels';

interface Coverage {
  ok: number;
  parseFailed: number;
  fetchFailed: number;
  firstAt: number | null;
  lastOkAt: number | null;
}

interface Seller {
  marketplaceCode: string;
  sellerRef: string;
  sellerName: string;
  groupId: string | null;
  groupName: string | null;
  operatorNote: string | null;
  listingCount: number;
  observationCount: number;
  buyboxCount: number;
  buyboxRate: number;
  avgRank: number | null;
  minPrice: string | null;
  maxPrice: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
}

interface OwnStore {
  marketplaceCode: string;
  displayName: string;
  sellerRef: string | null;
  listingCount: number;
  observationCount: number;
  buyboxCount: number;
  buyboxRate: number;
}

interface Report {
  filters: { sinceMs: number; untilMs: number; marketplaceCode: string | null };
  sellers: Seller[];
  groups: { id: string; displayName: string; note: string | null }[];
  unidentifiedObservations: number;
  coverage: Coverage;
  ownStores: OwnStore[];
  ownSellerUnresolved: { marketplaceCode: string; displayName: string; configuredRef: string | null }[];
}

function daysAgo(n: number): number {
  return Date.now() - n * 24 * 60 * 60 * 1000;
}

/** Stable identity for "the report has not arrived yet". */
const NO_SELLERS: never[] = [];

type ColumnId =
  | 'sellerName'
  | 'marketplace'
  | 'listingCount'
  | 'observationCount'
  | 'buyboxCount'
  | 'avgRank'
  | 'priceRange'
  | 'firstSeenAt'
  | 'lastSeenAt';

/** Column customisation (doc 06 §4.1) — same `useColumnPrefs` setup as `/listings`. */
const COLUMN_DEFS: ColumnDef<ColumnId>[] = [
  { id: 'sellerName', label: 'Satıcı', defaultWidth: 220 },
  { id: 'marketplace', label: 'Pazaryeri', defaultWidth: 100 },
  { id: 'listingCount', label: 'Ürünümüz', defaultWidth: 90 },
  { id: 'observationCount', label: 'Teklif', defaultWidth: 90 },
  { id: 'buyboxCount', label: 'Buybox', defaultWidth: 110 },
  { id: 'avgRank', label: 'Ort. sıra', defaultWidth: 80 },
  { id: 'priceRange', label: 'Fiyat aralığı', defaultWidth: 150 },
  { id: 'firstSeenAt', label: 'İlk görülme', defaultWidth: 130 },
  { id: 'lastSeenAt', label: 'Son görülme', defaultWidth: 130 },
];

function renderSellerCell(id: ColumnId, s: Seller): React.ReactNode {
  switch (id) {
    case 'sellerName':
      return (
        <>
          <Link
            className="font-medium text-(--color-accent) hover:underline"
            href={`/competitors/sellers/${s.marketplaceCode}/${encodeURIComponent(s.sellerRef)}`}
          >
            {s.sellerName || s.sellerRef}
          </Link>
          {s.groupName && (
            <span className="ml-2 rounded bg-(--color-chip-bg) px-1.5 py-0.5 text-xs text-(--color-chip-text)">
              {s.groupName}
            </span>
          )}
          {s.operatorNote && <div className="text-xs text-(--color-muted)">{s.operatorNote}</div>}
        </>
      );
    case 'marketplace':
      return labelOf(MARKETPLACE_LABELS, s.marketplaceCode);
    case 'listingCount':
      return formatNumber(s.listingCount);
    case 'observationCount':
      return formatNumber(s.observationCount);
    case 'buyboxCount':
      return (
        <>
          {formatNumber(s.buyboxCount)}
          <span className="ml-1 text-xs text-(--color-muted)">({formatPercent(s.buyboxRate * 100)})</span>
        </>
      );
    case 'avgRank':
      return s.avgRank === null ? '—' : s.avgRank.toFixed(1);
    case 'priceRange':
      return s.minPrice === null
        ? '—'
        : formatMoneyRange(BigInt(s.minPrice), s.maxPrice === null ? null : BigInt(s.maxPrice));
    case 'firstSeenAt':
      return <>≥ {formatDateTime(s.firstSeenAt)}</>;
    case 'lastSeenAt':
      return formatDateTime(s.lastSeenAt);
  }
}

export function SellersClient() {
  // The pressed period is its own state: an option value computed from `daysAgo()` never equals
  // the stored instant again once the clock moves (the redesign phase-2 bug).
  const [periodDays, setPeriodDays] = useState('30');
  const [sinceMs, setSinceMs] = useState(() => daysAgo(30));
  const [marketplaceCode, setMarketplaceCode] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  /** The load's own failure, kept apart from `report` (doc 15 §3.2) so a failed refetch over an
   * already-loaded report reads as "stale, refresh failed" rather than wiping the screen. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const paged = usePagedRows(report?.sellers ?? NO_SELLERS, {
    resetKey: `${sinceMs}|${marketplaceCode}`,
  });
  const columns = useColumnPrefs('competitor-sellers-columns-v1', COLUMN_DEFS);

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams({ sinceMs: String(sinceMs) });
    if (marketplaceCode) params.set('marketplaceCode', marketplaceCode);
    fetch(`/api/competitors/sellers?${params}`)
      .then((res) =>
        res.ok
          ? res.json()
          : Promise.reject(new Error(`Rakip satıcı raporu yüklenemedi (HTTP ${res.status}).`)),
      )
      .then((data: Report) => {
        setReport(data);
        setLoadError(null);
      })
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [sinceMs, marketplaceCode]);

  useEffect(load, [load]);

  // The primary load's six-state handling (doc 15 §3.2): a failed first load is retryable and
  // never shares a line with the loading state; a first load in flight says so on its own.
  if (!report && loadError) {
    return (
      <div className="space-y-4 p-6">
        <ErrorState message={loadError} onRetry={load} />
      </div>
    );
  }
  if (!report) {
    return (
      <div className="space-y-4 p-6">
        <LoadingState message="Rakip satıcı raporu yükleniyor…" skeletonRows={3} />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        title="Rakip Satıcılar"
        breadcrumb={[{ label: 'Satış' }, { label: 'Rakip Satıcılar' }]}
        description={
          <>
            İzlediğimiz ürünlerde karşımıza çıkan satıcılar, en çok çakışandan başlayarak. Bu veriler{' '}
            <strong>tekliflerden</strong> gelir; bir satıcının ürünü kaç kez <em>listelediğini</em> gösterir,
            kaç adet sattığını değil.
          </>
        }
        action={
          <div className="flex flex-wrap items-end gap-3">
            <div className="text-sm">
              <span className="mb-1 block text-(--color-muted)">Dönem</span>
              <SegmentedFilter
                label="Dönem"
                value={periodDays}
                onChange={(v) => {
                  setPeriodDays(v);
                  setSinceMs(daysAgo(Number(v)));
                }}
                options={[
                  { value: '7', label: 'Son 7 gün' },
                  { value: '30', label: 'Son 30 gün' },
                  { value: '90', label: 'Son 90 gün' },
                ]}
              />
            </div>
            <div className="text-sm">
              <span className="mb-1 block text-(--color-muted)">Pazaryeri</span>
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
          </div>
        }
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

      <CoverageBadge coverage={report.coverage} sinceMs={report.filters.sinceMs} />

      {/* Our own store is in the archive by necessity — a rank means nothing without the
          offers it ranks among — so this screen has to know which offer is ours. When it
          cannot, we sit at the top of the competitor list on 100% of our own listings and
          the report simply looks wrong, with nothing pointing at the cause. */}
      {report.ownSellerUnresolved.length > 0 && (
        <div className="rounded border border-(--color-danger-border) bg-(--color-danger-bg) p-4 text-sm text-(--color-danger)">
          <strong className="block">Kendi mağazanız bu listede rakip olarak görünüyor.</strong>
          <ul className="mt-2 space-y-1">
            {report.ownSellerUnresolved.map((m) => (
              <li key={m.marketplaceCode}>
                <strong>{m.displayName}</strong>:{' '}
                {m.configuredRef === null
                  ? 'satıcı referansı tanımlı değil'
                  : `tanımlı satıcı referansı (${m.configuredRef}) bu pazaryerinin tekliflerinde hiç görülmedi`}
              </li>
            ))}
          </ul>
          <p className="mt-2">
            Kendi teklifimizi ayırt edebilmek için pazaryerindeki satıcı kimliğimiz gerekir; isme göre
            eşleştirme yapılmaz.{' '}
            <Link className="underline" href="/settings/marketplaces">
              Pazaryerleri
            </Link>{' '}
            ekranından &ldquo;Satıcı Referansı&rdquo; alanını düzeltin — aşağıdaki tüm sayılar o zaman
            yalnızca rakipleri sayar.
          </p>
        </div>
      )}

      {report.ownStores.length > 0 && (
        <div className="rounded border border-(--color-border) bg-(--color-hover) p-3 text-sm">
          <span className="font-medium">Kendi mağazamız</span> (rakip listesinden çıkarıldı):{' '}
          {report.ownStores.map((o, i) => (
            <span key={o.marketplaceCode}>
              {i > 0 && ' · '}
              {o.displayName} — {formatNumber(o.listingCount)} üründe, {formatNumber(o.buyboxCount)} kez
              buybox ({formatPercent(o.buyboxRate * 100)})
            </span>
          ))}
        </div>
      )}

      {report.unidentifiedObservations > 0 && (
        <div className="rounded border border-(--color-warning-border) bg-(--color-warning-bg) p-3 text-sm">
          Bu dönemde <strong>{formatNumber(report.unidentifiedObservations)}</strong> teklif, pazaryerinin
          satıcı kimliği vermediği için aşağıdaki listede yer almıyor. Bu teklifler isme göre eşleştirilmez —
          aynı isim aynı firma anlamına gelmediği için yanlış satıcıya atfetmektense hiç atfetmemek tercih
          edilir.
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        <ColumnMenu defs={COLUMN_DEFS} prefs={columns} />
        <Button
          variant="secondary"
          size="sm"
          icon={Download}
          type="button"
          onClick={() =>
            downloadCsv(
              'rakip-saticilar.csv',
              report.sellers.map((s) => ({
                Satıcı: s.sellerName,
                Pazaryeri: s.marketplaceCode,
                Grup: s.groupName ?? '',
                Ürünümüz: s.listingCount,
                Teklif: s.observationCount,
                Buybox: s.buyboxCount,
                'Buybox %': (s.buyboxRate * 100).toFixed(1),
                'Ort. Sıra': s.avgRank ?? '',
                'Min Fiyat': kurusToDecimal(s.minPrice),
                'Max Fiyat': kurusToDecimal(s.maxPrice),
                'İlk Görülme': formatDateTime(s.firstSeenAt),
                'Son Görülme': formatDateTime(s.lastSeenAt),
              })),
            )
          }
        >
          Excel&apos;e Aktar
        </Button>
      </div>

      <TableFrame>
        <NativeTable gridId="sellers-client-table-1" className="text-sm" style={resizableTableStyle(COLUMN_DEFS, columns)} pagination={paged}>
          <thead className={`${STICKY_HEAD} text-left`}>
            <tr>
              {COLUMN_DEFS.filter((d) => columns.isVisible(d.id)).map((d) => (
                <ResizableTh key={d.id} id={d.id} prefs={columns} className="px-3 py-2">
                  {d.label}
                </ResizableTh>
              ))}
            </tr>
          </thead>
          <tbody>
            {paged.allRows.map((s) => (
              <tr key={`${s.marketplaceCode}:${s.sellerRef}`} className="border-t border-(--color-border)">
                {COLUMN_DEFS.filter((d) => columns.isVisible(d.id)).map((d) => (
                  <td
                    key={d.id}
                    className={`px-3 py-2 ${
                      d.id === 'listingCount' ||
                      d.id === 'observationCount' ||
                      d.id === 'buyboxCount' ||
                      d.id === 'avgRank' ||
                      d.id === 'priceRange'
                        ? 'text-right'
                        : ''
                    } ${d.id === 'listingCount' ? 'font-medium' : ''}`}
                  >
                    {renderSellerCell(d.id, s)}
                  </td>
                ))}
              </tr>
            ))}
            {report.sellers.length === 0 && (
              <tr>
                <td
                  className="px-3 py-6 text-center text-(--color-muted)"
                  colSpan={COLUMN_DEFS.filter((d) => columns.isVisible(d.id)).length}
                >
                  Bu dönemde kayıtlı rakip teklifi yok. Tarama işi kapalıysa İşler ekranından açın, ya da
                  dönem/pazaryeri filtresini genişletin.
                </td>
              </tr>
            )}
          </tbody>
        </NativeTable>
      </TableFrame>

      <Pagination state={paged} label="satıcı" />

      <p className="text-xs text-(--color-muted)">
        &ldquo;İlk görülme&rdquo; bir <em>gözlem</em> tarihidir, satışa başlama tarihi değil: satıcı ondan
        önce de orada olabilir, taramalar arasındaki boşlukta fark edilmemiş olabilir. Bu yüzden ≥ ile
        gösterilir.
      </p>
    </div>
  );
}
