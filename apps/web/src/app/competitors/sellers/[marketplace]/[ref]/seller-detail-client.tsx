'use client';
import { NativeTable } from '@/components/native-table/native-table';
import { DateFilter } from '@/components/brand-date/date-filter';
import { recent, bounds, turkeyDate } from '@/components/brand-date/dates';

import Link from 'next/link';
import { QuickPsfAction } from './quick-psf-action';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  type ColumnDef,
  ColumnMenu,
  Pagination,
  ResizableTh,
  STICKY_HEAD,
  TableFrame,
  useColumnPrefs,
  usePagedRows,
} from '@/components/table';
import { Download } from '@/components/icon';
import {
  Ago,
  Button,
  buttonClass,
  ErrorState,
  LoadingState,
  PageHeader,
  Select,
  StatCard,
  StatusBanner,
  TextInput,
} from '@/components/ui';
import { downloadCsv } from '@/lib/csv';
import {
  formatDateTime,
  formatMoney,
  formatMoneyRange,
  formatNumber,
  formatPercent,
  kurusToDecimal,
} from '@/lib/format';
import { PermissionFieldset } from '@/lib/permissions';
import { CoverageBadge, type Coverage } from '../../../coverage-badge';
import { labelOf, MARKETPLACE_LABELS } from '@/lib/labels';

interface SellerListing {
  listingId: string;
  marketplaceListingId: string;
  productName: string;
  baseStockCode: string | null;
  ourPrice: string;
  observationCount: number;
  buyboxCount: number;
  avgRank: number | null;
  minPrice: string | null;
  maxPrice: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
}

/**
 * One product of a **watched brand** this seller was seen on — the brand-audit half.
 *
 * The seller's period average is compared with the linked stock product's pack-adjusted PSF.
 */
interface SellerTrackedProduct {
  trackedProductId: string;
  marketplaceCode: string;
  productLabel: string;
  watchedBrandId: string | null;
  observationCount: number;
  buyboxCount: number;
  cheapestCount: number;
  brandProductId: string | null;
  sellerMean: string | null;
  cardPsf: string | null;
  difference: string | null;
  psfDeviationPct: number | null;
  buyboxMean: string | null;
  buyboxDeviationPct: number | null;
  minPrice: string | null;
  maxPrice: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
}

interface WatchedBrandOption {
  id: string;
  label: string;
  marketplaceCode: string;
}

interface Detail {
  filters: { sinceMs: number; untilMs: number; watchedBrandId: string | null };
  seller: {
    marketplaceCode: string;
    sellerRef: string;
    sellerName: string | null;
    operatorNote: string | null;
    isKnown: boolean;
  };
  group: { id: string; displayName: string; note: string | null } | null;
  /** The firm behind the storefront, once resolved (review 2026-11-25 O9). Absent from an older server. */
  identity?: {
    officialName: string | null;
    taxNumber: string | null;
    taxOffice: string | null;
    cityName: string | null;
    registeredEmailAddress: string | null;
    resolvedAt: number;
  } | null;
  groupMembers: { marketplaceCode: string; sellerRef: string }[];
  automaticStores?: { marketplaceCode: string; sellerRef: string; sellerName: string | null }[];
  listings: SellerListing[];
  trackedProducts: SellerTrackedProduct[];
  trackedTruncated: boolean;
  watchedBrands: WatchedBrandOption[];
  coverage: Coverage;
}

interface GroupOption {
  id: string;
  displayName: string;
}


/** Stable identity for "the detail has not arrived yet". */
const NO_LISTINGS: never[] = [];
const NO_TRACKED: never[] = [];

/** Mirrors `/watched-brands/sellers` — one threshold, so a seller is not "aggressive" on one screen and ordinary on the other. */
const DEVIATION_ALERT_PCT = -15;

type ColumnId =
  | 'productName'
  | 'ourPrice'
  | 'priceRange'
  | 'observationCount'
  | 'buyboxCount'
  | 'avgRank'
  | 'firstSeenAt'
  | 'lastSeenAt';

/** Column customisation (doc 06 §4.1) — same `useColumnPrefs` setup as `/listings`. */
const COLUMN_DEFS: ColumnDef<ColumnId>[] = [
  { id: 'productName', label: 'Ürün', defaultWidth: 260 },
  { id: 'ourPrice', label: 'Bizim fiyatımız', defaultWidth: 130 },
  { id: 'priceRange', label: 'Onun fiyat aralığı', defaultWidth: 150 },
  { id: 'observationCount', label: 'Teklif', defaultWidth: 80 },
  { id: 'buyboxCount', label: 'Buybox', defaultWidth: 80 },
  { id: 'avgRank', label: 'Ort. sıra', defaultWidth: 80 },
  { id: 'firstSeenAt', label: 'İlk görülme', defaultWidth: 130 },
  { id: 'lastSeenAt', label: 'Son görülme', defaultWidth: 130 },
];

const RIGHT_ALIGNED = new Set<ColumnId>([
  'ourPrice',
  'priceRange',
  'observationCount',
  'buyboxCount',
  'avgRank',
]);

function renderListingCell(id: ColumnId, l: SellerListing): React.ReactNode {
  switch (id) {
    case 'productName':
      return (
        <>
          <Link className="text-(--color-accent) hover:underline" href={`/listings/${l.listingId}`}>
            {l.productName}
          </Link>
          <div className="text-xs text-(--color-muted)">{l.baseStockCode ?? l.marketplaceListingId}</div>
        </>
      );
    case 'ourPrice':
      return formatMoney(BigInt(l.ourPrice));
    case 'priceRange':
      return l.minPrice === null
        ? '—'
        : formatMoneyRange(BigInt(l.minPrice), l.maxPrice === null ? null : BigInt(l.maxPrice));
    case 'observationCount':
      return formatNumber(l.observationCount);
    case 'buyboxCount':
      return formatNumber(l.buyboxCount);
    case 'avgRank':
      return l.avgRank === null ? '—' : l.avgRank.toFixed(1);
    case 'firstSeenAt':
      return (
        <>
          ≥ <Ago at={l.firstSeenAt} />
        </>
      );
    case 'lastSeenAt':
      return <Ago at={l.lastSeenAt} />;
  }
}

type TrackedColumnId =
  | 'productLabel'
  | 'priceRange'
  | 'deviation'
  | 'buyboxDeviation'
  | 'observationCount'
  | 'buyboxCount'
  | 'cheapestCount'
  | 'firstSeenAt'
  | 'lastSeenAt';

const TRACKED_COLUMN_DEFS: ColumnDef<TrackedColumnId>[] = [
  { id: 'productLabel', label: 'Ürün', defaultWidth: 300 },
  { id: 'priceRange', label: 'Onun fiyat aralığı', defaultWidth: 160 },
  { id: 'deviation', label: 'Piyasa sapması', defaultWidth: 130 },
  { id: 'buyboxDeviation', label: 'Buybox sapması', defaultWidth: 140 },
  { id: 'observationCount', label: 'Teklif', defaultWidth: 80 },
  { id: 'buyboxCount', label: 'Buybox', defaultWidth: 110 },
  { id: 'cheapestCount', label: 'En ucuz', defaultWidth: 110 },
  { id: 'firstSeenAt', label: 'İlk görülme', defaultWidth: 130, hiddenByDefault: true },
  { id: 'lastSeenAt', label: 'Son görülme', defaultWidth: 130 },
];

const TRACKED_RIGHT_ALIGNED = new Set<TrackedColumnId>([
  'priceRange',
  'deviation',
  'buyboxDeviation',
  'observationCount',
  'buyboxCount',
  'cheapestCount',
]);

function renderTrackedCell(id: TrackedColumnId, t: SellerTrackedProduct, reload: () => void): React.ReactNode {
  switch (id) {
    case 'productLabel':
      return (
        <Link
          className="text-(--color-accent) hover:underline"
          href={`/tracked-products/${t.trackedProductId}`}
        >
          {t.productLabel}
          <span className="block text-xs text-(--color-muted)">{labelOf(MARKETPLACE_LABELS, t.marketplaceCode)}</span>
        </Link>
      );
    case 'priceRange':
      return t.minPrice === null
        ? '—'
        : formatMoneyRange(BigInt(t.minPrice), t.maxPrice === null ? null : BigInt(t.maxPrice));
    case 'buyboxDeviation':
      if (t.buyboxDeviationPct == null || t.buyboxMean == null || t.sellerMean == null) return '—';
      return (
        <span className="tabular-nums" title={`Satıcı ortalaması: ${formatMoney(BigInt(t.sellerMean))} · Buybox ortalaması: ${formatMoney(BigInt(t.buyboxMean))}`}>
          {formatPercent(t.buyboxDeviationPct)}
        </span>
      );
    case 'deviation':
      if (!t.brandProductId || !t.cardPsf) return <QuickPsfAction trackedId={t.trackedProductId} stockId={t.brandProductId} label={t.productLabel} onSaved={reload} />;
      if (t.psfDeviationPct === null || t.difference === null || t.sellerMean === null) return '—';
      return (
        <span
          className={`tabular-nums${t.psfDeviationPct <= DEVIATION_ALERT_PCT ? ' font-medium text-(--color-warning)' : ''}`}
          title={`Satıcı ortalaması: ${formatMoney(BigInt(t.sellerMean))} · Kart PSF: ${formatMoney(BigInt(t.cardPsf))}`}
        >
          {formatPercent(t.psfDeviationPct)}
          <small className="block">{formatMoney(BigInt(t.difference))}</small>
        </span>
      );
    case 'observationCount':
      return formatNumber(t.observationCount);
    case 'buyboxCount':
      return (
        <>
          {formatNumber(t.buyboxCount)}
          <span className="ml-1 text-xs text-(--color-muted)">
            {t.observationCount > 0 ? formatPercent((t.buyboxCount / t.observationCount) * 100) : '—'}
          </span>
        </>
      );
    case 'cheapestCount':
      // Separate from buybox on purpose: rank 1 is who *wins* the buybox, which the marketplace
      // decides on delivery and seller score too, not only on price (doc 06 §12.4).
      return (
        <>
          {formatNumber(t.cheapestCount)}
          <span className="ml-1 text-xs text-(--color-muted)">
            {t.observationCount > 0 ? formatPercent((t.cheapestCount / t.observationCount) * 100) : '—'}
          </span>
        </>
      );
    case 'firstSeenAt':
      return (
        <>
          ≥ <Ago at={t.firstSeenAt} />
        </>
      );
    case 'lastSeenAt':
      return <Ago at={t.lastSeenAt} />;
  }
}

export function SellerDetailClient({ marketplace, sellerRef }: { marketplace: string; sellerRef: string }) {
  const searchParams = useSearchParams();
  // Seeded from the link, then owned by the controls below — the same one-way rule
  // `/tracked-products` follows. A finding link carries the window and the brand it is about, so
  // the operator lands on the rows the alert named rather than on the seller's whole footprint.
  const [range,setRange]=useState(()=>{
    const since=Number(searchParams.get('sinceMs')), until=Number(searchParams.get('untilMs'));
    const fallback=recent();
    return {from:since>0 && Number.isFinite(since)?turkeyDate(since):fallback.from,to:until>0 && Number.isFinite(until)?turkeyDate(until):fallback.to};
  });
  const {sinceMs,untilMs}=bounds(range);
  const [watchedBrandId, setWatchedBrandId] = useState(() => searchParams.get('watchedBrandId') ?? '');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [groups, setGroups] = useState<GroupOption[]>([]);
  // This page serves both modules (doc 17 §1.3). Assumed on until `/api/modules` says otherwise,
  // so a seller install never flickers its own section away.
  const [sellerModule, setSellerModule] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newGroupName, setNewGroupName] = useState('');
  const paged = usePagedRows(detail?.listings ?? NO_LISTINGS, { resetKey: String(sinceMs)+String(untilMs) });
  const columns = useColumnPrefs('competitor-seller-detail-columns-v1', COLUMN_DEFS);
  const trackedPaged = usePagedRows(detail?.trackedProducts ?? NO_TRACKED, {
    resetKey: `${sinceMs}|${untilMs}|${watchedBrandId}`,
  });
  const trackedColumns = useColumnPrefs('competitor-seller-detail-tracked-columns-v1', TRACKED_COLUMN_DEFS);

  const load = useCallback(() => {
    setError(null);
    const params = new URLSearchParams({ sinceMs: String(sinceMs), untilMs:String(untilMs) });
    if (watchedBrandId) params.set('watchedBrandId', watchedBrandId);
    fetch(`/api/competitors/sellers/${marketplace}/${encodeURIComponent(sellerRef)}?${params}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Satıcı yüklenemedi.'))))
      .then((data: Detail) => setDetail(data))
      .catch((e: Error) => setError(e.message));
    fetch('/api/competitors/sellers/group')
      .then((res) => (res.ok ? res.json() : undefined))
      .then((data: { groups: GroupOption[] } | undefined) => data && setGroups(data.groups))
      .catch(() => undefined);
  }, [marketplace, sellerRef, untilMs,sinceMs, watchedBrandId]);

  useEffect(load, [load]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/modules')
      .then((res) => (res.ok ? res.json() : undefined))
      .then((data: { modules: { seller: boolean } } | undefined) => {
        if (!cancelled && data) setSellerModule(data.modules.seller);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function post(body: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/competitors/sellers/group', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        throw new Error(data.error ?? 'İşlem başarısız.');
      }
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Loading and error never share a line (doc 15 §3.2) — the operator needs to tell "nothing has
  // arrived yet" from "the request failed" at a glance, and a `Tekrar dene` button only makes
  // sense once something has actually gone wrong.
  if (error && !detail) {
    return (
      <div className="p-6">
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="p-6">
        <LoadingState message="Satıcı yükleniyor…" skeletonRows={3} />
      </div>
    );
  }

  const totalObservations = detail.listings.reduce((n, l) => n + l.observationCount, 0);
  const totalBuybox = detail.listings.reduce((n, l) => n + l.buyboxCount, 0);
  const trackedObservations = detail.trackedProducts.reduce((n, t) => n + t.observationCount, 0);
  const trackedBuybox = detail.trackedProducts.reduce((n, t) => n + t.buyboxCount, 0);
  const trackedVisible = TRACKED_COLUMN_DEFS.filter((d) => trackedColumns.isVisible(d.id));
  const selectedBrand = detail.watchedBrands.find((b) => b.id === watchedBrandId);

  return (
    <div className="space-y-6">
      <PageHeader
        title={detail.seller.sellerName || detail.seller.sellerRef}
        breadcrumb={
          sellerModule
            ? [
                { label: 'Satış' },
                { label: 'Rakip Satıcılar', href: '/competitors/sellers' },
                { label: detail.seller.sellerName || detail.seller.sellerRef },
              ]
            : [
                { label: 'Marka Denetimi' },
                { label: 'Marka Satıcıları', href: '/watched-brands/sellers' },
                { label: detail.seller.sellerName || detail.seller.sellerRef },
              ]
        }
        description={
          <>
          {labelOf(MARKETPLACE_LABELS, detail.seller.marketplaceCode)} · {detail.seller.sellerRef}
          {!!detail.automaticStores?.length && (
            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span>Otomatik eşleşen mağazalar</span>
              {detail.automaticStores.map((store) => {
                const current = store.marketplaceCode === marketplace && store.sellerRef === sellerRef;
                const params = new URLSearchParams({ sinceMs: String(sinceMs), untilMs: String(untilMs) });
                if (watchedBrandId) params.set('watchedBrandId', watchedBrandId);
                const key = store.marketplaceCode + '::' + store.sellerRef;
                const caption = labelOf(MARKETPLACE_LABELS, store.marketplaceCode) + ' · ' + (store.sellerName || store.sellerRef);
                return current ? (
                  <strong key={key}>{caption}</strong>
                ) : (
                  <Link key={key} className="text-(--color-accent) hover:underline"
                    href={'/competitors/sellers/' + encodeURIComponent(store.marketplaceCode) + '/' + encodeURIComponent(store.sellerRef) + '?' + params}>
                    {caption}
                  </Link>
                );
              })}
            </span>
          )}
          {detail.group && (
            <>
              {' '}
              · Firma: <strong>{detail.group.displayName}</strong> ({detail.groupMembers.length} pazaryeri
              kimliği)
            </>
          )}
          </>
        }
        action={
          <div className="flex flex-wrap items-end gap-3">
            {sellerModule ? (
              <Link className={buttonClass('secondary', 'sm')} href="/competitors/sellers">
                ← Rakip satıcılar
              </Link>
            ) : (
              <Link className={buttonClass('secondary', 'sm')} href="/watched-brands/sellers">
                ← Marka satıcıları
              </Link>
            )}
            <div className="text-sm">
              <span className="mb-1 block text-(--color-muted)">Dönem</span>
              <DateFilter range={range} onChange={setRange}/>
            </div>
          </div>
        }
      />

      {error && <StatusBanner ok={false} message={error} />}

      {/* Both are about the seller's half: `coverage` is the competitor scrape of *our listings*,
          which a brand-only install never runs, so its "hiç tarama yapılmamış" would be a
          permanent red banner about a job that is not supposed to exist there. */}
      {sellerModule && (
        <>
          <CoverageBadge coverage={detail.coverage} sinceMs={detail.filters.sinceMs} />

          <p className="max-w-3xl text-sm text-(--color-muted)">
            Bu firma iki ayrı arşivde kayıtlı olabilir ve ikisi farklı soruyu cevaplar:{' '}
            <strong>sattığımız ürünlerde</strong> ne yaptığı, ve <strong>izlediğimiz markaların</strong>{' '}
            ürünlerinde ne yaptığı. İkisi de aşağıda, ayrı ayrı. Bir marka sahibi için ikincisi çoğunlukla
            doludur ve birincisi boştur — bu bir veri eksikliği değil, o firmayla ortak sattığımız ürün
            olmadığı anlamına gelir.
          </p>
        </>
      )}

      {detail.identity && (
        <section
          className="rounded-xl border border-(--color-border) bg-(--color-surface) p-5 shadow-(--shadow-card)"
          aria-labelledby="firm-heading"
        >
          <h2 id="firm-heading" className="text-[15px] font-semibold">
            Firma
          </h2>
          <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-(--color-muted)">Ticari unvan</dt>
            <dd>{detail.identity.officialName ?? '—'}</dd>
            <dt className="text-(--color-muted)">Vergi / TC no</dt>
            <dd className="font-mono">{detail.identity.taxNumber ?? '—'}</dd>
            <dt className="text-(--color-muted)">Vergi dairesi</dt>
            <dd>{detail.identity.taxOffice ?? '—'}</dd>
            <dt className="text-(--color-muted)">Şehir</dt>
            <dd>{detail.identity.cityName ?? '—'}</dd>
            <dt className="text-(--color-muted)">KEP</dt>
            <dd>{detail.identity.registeredEmailAddress ?? '—'}</dd>
          </dl>
          <p className="mt-2 text-xs text-(--color-muted)">
            Pazaryerinin satıcı sayfasından okundu: <Ago at={detail.identity.resolvedAt} />. Yenilemek için{' '}
            <Link className="underline" href="/watched-brands/sellers">
              Marka Satıcıları
            </Link>{' '}
            ekranındaki <strong>Kimlik</strong> panelini kullanın.
          </p>
        </section>
      )}

      <section className="rounded-xl border border-(--color-border) bg-(--color-surface) p-5 shadow-(--shadow-card)" aria-labelledby="identity-heading">
        <h2 id="identity-heading" className="text-[15px] font-semibold">
          Kimlik eşleme
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-(--color-muted)">
          Pazaryerleri kendi kimlik numaralarını verir; Trendyol&apos;daki bir numara ile
          Hepsiburada&apos;daki aynı numara ilgisizdir. İki kimliğin aynı firma olduğunu yalnızca siz
          bilebilirsiniz — sistem bunu isim benzerliğinden <strong>asla</strong> tahmin etmez, çünkü yanlış
          birleştirme alarmın yanlış firmada çalışmasına yol açar ve bu dışarıdan doğru görünür.
        </p>

        {!detail.seller.isKnown ? (
          <p className="mt-3 rounded border border-(--color-warning-border) bg-(--color-warning-bg) p-3 text-sm">
            Bu satıcı henüz kalıcı olarak kaydedilmemiş — aşağıdaki rakamlar geçmiş tekliflerden geliyor. Bir
            tarama çalıştıktan sonra bu hesabı bir firmaya bağlayabilirsiniz.
          </p>
        ) : (
          // Review 2026-11-25 O8: closed to a role that cannot write it, rather than failing on submit.
          <PermissionFieldset permission="catalogue.manage">
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="text-sm">
              <span className="mb-1 block text-(--color-muted)">Bağlı olduğu firma</span>
              <Select
                disabled={busy}
                value={detail.group?.id ?? ''}
                onChange={(e) =>
                  post({
                    action: 'assign',
                    marketplaceCode: marketplace,
                    sellerRef,
                    groupId: e.target.value || null,
                  })
                }
                options={[
                  { value: '', label: '— firma seçilmedi —' },
                  ...groups.map((g) => ({ value: g.id, label: g.displayName })),
                ]}
              />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-(--color-muted)">Yeni firma adı</span>
              <TextInput
                placeholder="ör. PETNOSSA"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
              />
            </label>
            <Button
              size="sm"
              type="button"
              disabled={busy || newGroupName.trim() === ''}
              onClick={async () => {
                await post({ action: 'createGroup', displayName: newGroupName.trim() });
                setNewGroupName('');
              }}
            >
              Oluştur
            </Button>
            {/* A control mid-request must say so, not only disable (doc 15 §3.2) — both the group
                dropdown and the create button share this one request. */}
            {busy && (
              <span aria-live="polite" className="text-sm text-(--color-muted)">
                Kaydediliyor…
              </span>
            )}
          </div>
          </PermissionFieldset>
        )}
      </section>

      {/* ================= sattığımız ürünler ================= */}
      {sellerModule && (
        <section className="space-y-3" aria-labelledby="our-listings-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="our-listings-heading" className="text-[15px] font-semibold">
              Sattığımız ürünlerde
            </h2>
            <span className="text-xs text-(--color-muted)">
              Rakip taramasından — bizim ilanlarımızın sayfalarında görülen teklifler
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <StatCard label="Çakıştığımız ürün" value={formatNumber(detail.listings.length)} />
            <StatCard label="Kayıtlı teklif" value={formatNumber(totalObservations)} />
            <StatCard
              label="Buybox'ta görüldüğü"
              value={formatNumber(totalBuybox)}
              delta={totalObservations > 0 ? formatPercent((totalBuybox / totalObservations) * 100) : '—'}
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <ColumnMenu defs={COLUMN_DEFS} prefs={columns} />
            <Button
              variant="secondary"
              size="sm"
              icon={Download}
              type="button"
              disabled={detail.listings.length === 0}
              onClick={() =>
                downloadCsv(
                  `rakip-satici-${detail.seller.sellerRef}.csv`,
                  detail.listings.map((l) => ({
                    Ürün: l.productName,
                    'Stok Kodu': l.baseStockCode ?? l.marketplaceListingId,
                    'Bizim Fiyatımız': kurusToDecimal(l.ourPrice),
                    'Min Fiyat': kurusToDecimal(l.minPrice),
                    'Max Fiyat': kurusToDecimal(l.maxPrice),
                    Teklif: l.observationCount,
                    Buybox: l.buyboxCount,
                    'Ort. Sıra': l.avgRank ?? '',
                    'İlk Görülme': formatDateTime(l.firstSeenAt),
                    'Son Görülme': formatDateTime(l.lastSeenAt),
                  })),
                )
              }
            >
              Excel&apos;e Aktar
            </Button>
          </div>

          <TableFrame maxHeight="none">
            <NativeTable gridId="seller-detail-client-1" pagination={paged}>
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
                {paged.allRows.map((l) => (
                  <tr key={l.listingId} className="border-t border-(--color-border)">
                    {COLUMN_DEFS.filter((d) => columns.isVisible(d.id)).map((d) => (
                      <td key={d.id} className={`px-3 py-2 ${RIGHT_ALIGNED.has(d.id) ? 'text-right' : ''}`}>
                        {renderListingCell(d.id, l)}
                      </td>
                    ))}
                  </tr>
                ))}
                {detail.listings.length === 0 && (
                  <tr>
                    <td
                      className="px-3 py-6 text-center text-(--color-muted)"
                      colSpan={COLUMN_DEFS.filter((d) => columns.isVisible(d.id)).length}
                    >
                      {/* Says what the emptiness *means*. A brand-owner install reaches this page
                      from a finding about a seller we share no product with, and a bare "kayıt
                      yok" there reads as lost data rather than as the correct answer. */}
                      <div>Bu dönemde bu satıcıyla çakıştığımız bir ürün yok.</div>
                      <div className="mt-1 text-xs">
                        {detail.trackedProducts.length > 0
                          ? 'Bu firma bizim sattığımız ürünlerde görülmedi — aşağıdaki izlenen marka ürünlerinde görüldü.'
                          : 'Bu satıcıyla ortak sattığımız bir ürün bulunmuyor.'}
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </NativeTable>
          </TableFrame>

          <Pagination state={paged} label="ürün" />
        </section>
      )}

      {/* ================= izlenen marka ürünleri ================= */}
      <section className="space-y-3" aria-labelledby="tracked-products-heading">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="tracked-products-heading" className="text-[15px] font-semibold">
              İzlenen marka ürünlerinde
            </h2>
            <span className="text-xs text-(--color-muted)">
              Marka kataloğu taramasından — sattığımız ürünler olmak zorunda değil
            </span>
          </div>
          <label className="text-sm">
            <span className="mb-1 block text-(--color-muted)">Marka</span>
            {/* Default is every watched brand: "bu firma izlediğimiz her şeyde ne yapıyor"
                is the question the audit is for. A finding link narrows it on arrival. */}
            <Select
              value={watchedBrandId}
              onChange={(e) => setWatchedBrandId(e.target.value)}
              options={[
                { value: '', label: 'Tüm izlenen markalar' },
                ...detail.watchedBrands.map((b) => ({ value: b.id, label: `${b.label} (${labelOf(MARKETPLACE_LABELS, b.marketplaceCode)})` })),
              ]}
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <StatCard label="Görüldüğü ürün" value={formatNumber(detail.trackedProducts.length)} />
          <StatCard label="Kayıtlı teklif" value={formatNumber(trackedObservations)} />
          <StatCard
            label="Buybox'ta görüldüğü"
            value={formatNumber(trackedBuybox)}
            delta={trackedObservations > 0 ? formatPercent((trackedBuybox / trackedObservations) * 100) : '—'}
          />
        </div>

        {detail.trackedTruncated && (
          <p className="rounded border border-(--color-warning-border) bg-(--color-warning-bg) p-2 text-xs">
            Bu satıcı listelenebilecekten daha fazla üründe görülmüş; en son görüldükleri başta olmak üzere
            ilk {formatNumber(detail.trackedProducts.length)} ürün gösteriliyor. Daraltmak için yukarıdan bir
            marka seçin.
          </p>
        )}

        <div className="flex items-center justify-end gap-2">
          <ColumnMenu defs={TRACKED_COLUMN_DEFS} prefs={trackedColumns} />
          <Button
            variant="secondary"
            size="sm"
            icon={Download}
            type="button"
            disabled={detail.trackedProducts.length === 0}
            onClick={() =>
              downloadCsv(
                `marka-satici-${detail.seller.sellerRef}.csv`,
                detail.trackedProducts.map((t) => ({
                  Ürün: t.productLabel,
                  Pazaryeri: t.marketplaceCode,
                  'Min Fiyat': kurusToDecimal(t.minPrice),
                  'Max Fiyat': kurusToDecimal(t.maxPrice),
                  'Piyasa Sapması %': t.psfDeviationPct?.toFixed(1) ?? '',
                  'Buybox Sapması %': t.buyboxDeviationPct?.toFixed(1) ?? '',
                  'PSF Farkı (TL)': t.difference == null ? '' : kurusToDecimal(BigInt(t.difference)),
                  'Kart PSF (TL)': kurusToDecimal(t.cardPsf),
                  'Satıcı Ortalaması (TL)': kurusToDecimal(t.sellerMean),
                  Teklif: t.observationCount,
                  Buybox: t.buyboxCount,
                  'En Ucuz': t.cheapestCount,
                  'İlk Görülme': formatDateTime(t.firstSeenAt),
                  'Son Görülme': formatDateTime(t.lastSeenAt),
                })),
              )
            }
          >
            Excel&apos;e Aktar
          </Button>
        </div>

        <TableFrame maxHeight="none">
          <NativeTable gridId="seller-detail-client-2" pagination={trackedPaged}>
            <thead className={`${STICKY_HEAD} text-left`}>
              <tr>
                {trackedVisible.map((d) => (
                  <ResizableTh key={d.id} id={d.id} prefs={trackedColumns} className="px-3 py-2">
                    {d.label}
                  </ResizableTh>
                ))}
              </tr>
            </thead>
            <tbody>
              {trackedPaged.allRows.map((t) => (
                <tr key={t.trackedProductId} className="border-t border-(--color-border)">
                  {trackedVisible.map((d) => (
                    <td
                      key={d.id}
                      className={`px-3 py-2 ${TRACKED_RIGHT_ALIGNED.has(d.id) ? 'text-right' : ''}`}
                    >
                      {renderTrackedCell(d.id, t, load)}
                    </td>
                  ))}
                </tr>
              ))}
              {detail.trackedProducts.length === 0 && (
                <tr>
                  <td className="px-3 py-6 text-center text-(--color-muted)" colSpan={trackedVisible.length}>
                    <div>
                      {selectedBrand
                        ? `Bu dönemde ${selectedBrand.label} ürünlerinde bu satıcı görülmedi.`
                        : 'Bu dönemde izlenen marka ürünlerinde bu satıcı görülmedi.'}
                    </div>
                    <div className="mt-1 text-xs">
                      Marka kataloğu taraması kapalıysa veya bu dönemde çalışmadıysa burası boş kalır —{' '}
                      <Link className="text-(--color-accent) hover:underline" href="/watched-brands">
                        İzlenen Markalar
                      </Link>{' '}
                      ekranından kontrol edin.
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </NativeTable>
        </TableFrame>

        <Pagination state={trackedPaged} label="ürün" />
      </section>
    </div>
  );
}
