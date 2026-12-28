'use client';
import { LaneSortHeader } from '@/components/native-table/lane-sort-header';
import { pickLane, type Basis, type LaneSort } from '@/components/native-table/lane-sort';
import sortCss from '@/components/native-table/lane-sort.module.css';
import { NativeTable } from '@/components/native-table/native-table';
import { DateFilter } from '@/components/brand-date/date-filter';
import { recent, bounds } from '@/components/brand-date/dates';

import { foldSearch } from '@/lib/search';
import { Help } from '@/components/field-help';
import Link from 'next/link';
import { createContext, useContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type ColumnDef, Pagination, usePagedRows } from '@/components/table';
import {
  Ago,
  Button,
  Chip,
  TextInput,
  ErrorState,
  LoadingState,
  PageHeader,
  Section,
  SegmentedFilter,
  StatusBanner,
  type Tone,
} from '@/components/ui';
import { downloadCsv } from '@/lib/csv';
import { formatDateTime, formatMoneyRange, formatNumber, formatPercent, kurusToDecimal } from '@/lib/format';
import { labelOf, MARKETPLACE_LABELS, POLICY_VERDICT_LABELS } from '@/lib/labels';
import { PermissionFieldset } from '@/lib/permissions';
import { PolicyQuickDecision } from './policy-quick-decision';
import { SellerIdentityPanel } from './seller-identity-panel';

const matchLabels = { manual: 'Manuel', tax: 'VKN', title: 'Unvan' };
type Filter =
  'all' | 'trendyol' | 'hepsiburada' | 'joined' | 'inactive' | 'unmatched' | 'missing' | 'matched';
const statusLabels = { active: 'Aktif', passive: 'Pasif', unknown: 'Belirsiz' };
type OfferStatus = keyof typeof statusLabels;
interface Seller {
  presence?: { status: OfferStatus; offerCount: number; lastOfferAt: number | null };
  matchKind?: keyof typeof matchLabels | null;
  activity?: { joined: boolean; inactive: boolean; hours: number } | null;
  logo?: string | null;
  mersis?: string | null;

  autoKey?: string | null;
  vkn?: string | null;
  members?: Seller[];

  marketplaceCode: string;
  sellerRef: string;
  sellerName: string;
  groupId: string | null;
  groupName: string | null;
  operatorNote: string | null;
  productCount: number;
  observationCount: number;
  buyboxCount: number;
  cheapestCount: number;
  buyboxRate: number;
  /** Bu satıcının, markanın **tüm** buybox'ı içindeki payı — kendi maçlarındaki galibiyet oranı değil. */
  buyboxSharePct: number;
  cheapestRate: number;
  avgDeviationPct: number | null;
  /** `null` unless the report is scoped to a single brand — a verdict is per brand. */
  verdict: 'authorised' | 'blocked' | 'undefined' | null;
  minPrice: string | null;
  maxPrice: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  /** The firm behind the storefront, when it has been resolved (review 2026-11-25 O9). */
  identity?: { officialName: string | null; resolvedAt: number } | null;
}

interface Report {
  filters: {
    sinceMs: number;
    untilMs: number;
    marketplaceCode: string | null;
    watchedBrandId: string | null;
    groupId: string | null;
  };
  groups: { id: string; name: string }[];
  brands: { id: string; groupId: string; label: string; marketplaceCode: string }[];
  sellers: Seller[];
  unidentifiedCount: number;
  buybox: { totalLooks: number; unidentifiedLooks: number };
}

const Selection = createContext<{
  selected: ReadonlySet<string>;
  change: (keys: string[], checked: boolean) => void;
} | null>(null);
function RowCheck({ data }: { data: Seller }) {
  const selection = useContext(Selection);
  if (!data || !selection) return null;
  const keys = (data.members ?? [data]).map(sellerKey);
  return (
    <input
      type="checkbox"
      aria-label={(data.sellerName || data.sellerRef) + ' seç'}
      checked={keys.every((k) => selection.selected.has(k))}
      onChange={(e) => selection.change(keys, e.target.checked)}
    />
  );
}
function SellerLogo({ data }: { data: Seller }) {
  const urls = (data?.members ?? (data ? [data] : [])).flatMap((s) => (s.logo ? [s.logo] : []));
  return urls.length ? (
    <img
      loading="lazy"
      referrerPolicy="no-referrer"
      src={urls[0]}
      alt={(data?.sellerName ?? '') + ' mağaza logosu'}
      width={32}
      height={32}
      style={{ objectFit: 'contain', borderRadius: '50%' }}
      onError={(e) => {
        const img = e.currentTarget;
        if (urls[1] && img.src !== urls[1]) img.src = urls[1];
        else img.hidden = true;
      }}
    />
  ) : (
    '—'
  );
}
function columnKind(id: ColumnId) {
  const numeric = [
    'offerCount',
    'productCount',
    'observationCount',
    'buyboxCount',
    'buyboxSharePct',
    'cheapestCount',
    'deviation',
  ].includes(id);
  const date = id === 'lastOfferAt' || id === 'firstSeenAt' || id === 'lastSeenAt';
  return date ? 'date' : numeric ? 'number' : 'text';
}
function splitColumn(id: ColumnId) {
  return id !== 'sellerName' && id !== 'officialName' && id !== 'matched';
}
function extremes(id: ColumnId): [string, string] | undefined {
  if (id === 'priceRange') return ['En düşük fiyat', 'En yüksek fiyat'];
  if (id === 'identity') return ['Çözülmeyen öncelikli', 'Çözülen öncelikli'];
  if (columnKind(id) === 'date') return ['En eski tarih', 'En yeni tarih'];
  if (columnKind(id) === 'text') return ['Alfabetik ilk', 'Alfabetik son'];
}
function sortSource(id: ColumnId, data: Seller, basis: Basis) {
  return pickLane(
    data.members ?? [data],
    basis,
    (s) => s.marketplaceCode,
    (s) => {
      if (id === 'offerCount' && s.presence?.status === 'unknown') return null;
      if (id === 'identity') return Number(!!s.identity);
      if (id === 'priceRange') {
        if (s.minPrice == null) return null;
        return Number(basis === 'max' ? (s.maxPrice ?? s.minPrice) : s.minPrice);
      }
      const value = cellValue(id, s);
      return value instanceof Date ? value.getTime() : (value ?? null);
    },
  );
}
function cellValue(id: ColumnId, s: Seller) {
  switch (id) {
    case 'status':
      return statusLabels[s.presence?.status ?? 'unknown'];
    case 'offerCount':
      return s.presence?.offerCount ?? 0;
    case 'lastOfferAt':
      return s.presence?.lastOfferAt == null ? null : new Date(s.presence.lastOfferAt);
    case 'officialName':
      return s.identity?.officialName ?? '';
    case 'matched':
      return s.matchKind ? matchLabels[s.matchKind] : 'Eşleşmedi';
    case 'sellerName':
      return [s.sellerName, s.sellerRef, s.groupName, s.operatorNote].filter(Boolean).join(' ');
    case 'marketplace':
      return labelOf(MARKETPLACE_LABELS, s.marketplaceCode);
    case 'verdict':
      return s.verdict ? POLICY_VERDICT_LABELS[s.verdict] : '';
    case 'deviation':
      return s.avgDeviationPct;
    case 'priceRange':
      return s.minPrice === null
        ? null
        : formatMoneyRange(BigInt(s.minPrice), s.maxPrice === null ? null : BigInt(s.maxPrice));
    case 'identity':
      return s.identity ? 'Çözüldü ' + (s.identity.officialName ?? '') : 'Çözülmedi';
    case 'firstSeenAt':
    case 'lastSeenAt':
      return new Date(s[id]);
    default:
      return s[id];
  }
}
/**
 * Below the market by more than this, on average, and the row is called out.
 *
 * A starting point, not a rule — it is the figure a distributor asks about first, and the
 * threshold becomes configurable with the audit findings in Faz 6. Highlighted rather than
 * filtered on, because a seller 12% under the market may be perfectly entitled to be and the
 * screen is not in a position to know.
 */
const DEVIATION_ALERT_PCT = -15;

/** A seller first seen this recently is marked _yeni_ beside its undecided verdict. */
const NEW_SELLER_MS = 7 * 86_400_000;

/** Same vocabulary as `/watched-brands/policy` (`lib/labels.ts` `POLICY_VERDICT_LABELS`) — one word, one meaning, everywhere a verdict is shown. */
const VERDICT_TONE: Record<'authorised' | 'blocked' | 'undefined', Tone> = {
  authorised: 'ok',
  blocked: 'danger',
  undefined: 'neutral',
};

type ColumnId =
  | 'status'
  | 'offerCount'
  | 'lastOfferAt'
  | 'officialName'
  | 'matched'
  | 'sellerName'
  | 'verdict'
  | 'marketplace'
  | 'productCount'
  | 'observationCount'
  | 'buyboxCount'
  | 'cheapestCount'
  | 'deviation'
  | 'priceRange'
  | 'buyboxSharePct'
  | 'firstSeenAt'
  | 'lastSeenAt'
  | 'identity';

const COLUMN_DEFS: ColumnDef<ColumnId>[] = [
  { id: 'sellerName', label: 'Satıcı adı', defaultWidth: 188 },
  { id: 'officialName', label: 'Cari adı', defaultWidth: 240 },
  { id: 'marketplace', label: 'Pazaryeri', defaultWidth: 126, hiddenByDefault: false },
  { id: 'status', label: 'Durum', defaultWidth: 112 },
  { id: 'offerCount', label: 'Güncel teklif', defaultWidth: 136 },
  { id: 'lastOfferAt', label: 'Son teklif', defaultWidth: 166 },
  { id: 'matched', label: 'Eşleşme', defaultWidth: 115 },
  { id: 'verdict', label: 'Politika', defaultWidth: 128 },
  { id: 'productCount', label: 'Ürün', defaultWidth: 80 },
  { id: 'observationCount', label: 'Teklif', defaultWidth: 80, hiddenByDefault: true },
  { id: 'buyboxCount', label: 'Buybox', defaultWidth: 110 },
  { id: 'buyboxSharePct', label: 'Buybox payı', defaultWidth: 152 },
  { id: 'cheapestCount', label: 'En ucuz', defaultWidth: 110 },
  { id: 'deviation', label: 'Piyasa sapması', defaultWidth: 176 },
  { id: 'priceRange', label: 'Fiyat aralığı', defaultWidth: 170 },
  { id: 'firstSeenAt', label: 'İlk görülme', defaultWidth: 154, hiddenByDefault: true },
  { id: 'lastSeenAt', label: 'Son görülme', defaultWidth: 130 },
  { id: 'identity', label: 'Kimlik', defaultWidth: 90 },
];

/**
 * Mirrors `IDENTITY_BULK_MAX_SELLERS` in `packages/jobs` — the ceiling the bulk route enforces.
 * Copied rather than imported so the job package stays out of the client bundle.
 */
const IDENTITY_BULK_MAX_SELLERS = 200;

const sellerKey = (s: { marketplaceCode: string; sellerRef: string }) =>
  `${s.marketplaceCode}::${s.sellerRef}`;

/** One row of `/api/competitors/sellers/identity/export`. */
interface StoredIdentity {
  marketplaceCode: string;
  sellerRef: string;
  sellerName: string;
  officialName: string | null;
  taxNumber: string | null;
  taxOffice: string | null;
  registeredEmailAddress: string | null;
  address: string | null;
  cityName: string | null;
  countryName: string | null;
  sourceUrl: string;
  resolvedAt: number;
}

/**
 * The link into the seller page carries this screen's own scope — the window, and the brand when
 * one is selected. Without it the operator arrived at the seller's whole footprint and had to
 * rebuild the filter that produced the row they clicked.
 */
function sellerHref(s: Seller, sinceMs: number, untilMs: number, watchedBrandId: string | null): string {
  const params = new URLSearchParams({ sinceMs: String(sinceMs), untilMs: String(untilMs) });
  if (watchedBrandId) params.set('watchedBrandId', watchedBrandId);
  return `/competitors/sellers/${s.marketplaceCode}/${encodeURIComponent(s.sellerRef)}?${params}`;
}

function renderSellerCell(
  id: ColumnId,
  s: Seller,
  onResolveIdentity: (s: Seller) => void,
  sinceMs: number,
  untilMs: number,
  watchedBrandId: string | null,
  onPolicyChanged: () => void,
): React.ReactNode {
  switch (id) {
    case 'status': {
      const state = s.presence?.status ?? 'unknown';
      return <Chip tone={state === 'active' ? 'ok' : 'neutral'}>{statusLabels[state]}</Chip>;
    }
    case 'offerCount':
      return s.presence?.status === 'unknown' ? '—' : formatNumber(s.presence?.offerCount ?? 0);
    case 'lastOfferAt':
      return s.presence?.lastOfferAt == null ? '—' : formatDateTime(s.presence.lastOfferAt);
    case 'officialName':
      return (
        <div
          className="whitespace-normal break-words leading-snug"
          title={s.identity?.officialName ?? undefined}
        >
          {s.identity?.officialName || '—'}
        </div>
      );
    case 'matched':
      return (
        <Chip tone={s.matchKind ? 'ok' : 'neutral'}>
          {s.matchKind ? matchLabels[s.matchKind] : 'Eşleşmedi'}
        </Chip>
      );
    case 'sellerName':
      return (
        <>
          {/* The same seller-detail page the competitor screens link to. One company, one page —
              the identity is shared, and since 2026-08-29 that page carries *both* reports, so a
              seller we share no product with no longer lands on an empty table. */}
          <Link
            className="font-medium text-(--color-accent) hover:underline"
            href={sellerHref(s, sinceMs, untilMs, watchedBrandId)}
          >
            {s.sellerName || s.sellerRef}
          </Link>
          {s.groupName &&
            s.groupName.trim().toLocaleLowerCase('tr') !==
              (s.sellerName || s.sellerRef).trim().toLocaleLowerCase('tr') && (
              <span className="ml-2 rounded bg-(--color-chip-bg) px-1.5 py-0.5 text-xs text-(--color-chip-text)">
                {s.groupName}
              </span>
            )}
          {s.operatorNote && <div className="text-xs text-(--color-muted)">{s.operatorNote}</div>}
        </>
      );
    case 'verdict':
      // `undefined` renders muted, not as a warning: it is the state almost every seller is in,
      // and colouring it as a problem trains the operator to ignore the colour that matters.
      if (s.verdict === null && watchedBrandId) {
        return <span title="Bu pazaryerinde doğrudan marka bağlantısı yok">—</span>;
      }
      if (s.verdict === null) {
        return (
          <span
            className="text-xs text-(--color-muted)"
            title="Politika markaya özeldir — kapsamdan bir marka seçin"
          >
            marka seçin
          </span>
        );
      }
      // Brand roadmap §6.12: an undecided seller is decided here in one click, for this brand.
      if (s.verdict === 'undefined' && watchedBrandId !== null) {
        return (
          <span className="whitespace-nowrap">
            <Chip tone={VERDICT_TONE.undefined}>{POLICY_VERDICT_LABELS.undefined}</Chip>
            {Date.now() - s.firstSeenAt < NEW_SELLER_MS && (
              <span
                className="ml-1 text-xs text-(--color-warning)"
                title="Bu satıcı son 7 günde ilk kez görüldü"
              >
                yeni
              </span>
            )}
            <PolicyQuickDecision seller={s} watchedBrandId={watchedBrandId} onDecided={onPolicyChanged} />
          </span>
        );
      }
      return <Chip tone={VERDICT_TONE[s.verdict]}>{POLICY_VERDICT_LABELS[s.verdict]}</Chip>;
    case 'marketplace':
      return labelOf(MARKETPLACE_LABELS, s.marketplaceCode);
    case 'productCount':
      return <span className="tabular-nums">{formatNumber(s.productCount)}</span>;
    case 'observationCount':
      return <span className="tabular-nums">{formatNumber(s.observationCount)}</span>;
    case 'buyboxCount':
      return (
        <span className="tabular-nums">
          {formatNumber(s.buyboxCount)}
          <span className="ml-1 text-xs text-(--color-muted)">({formatPercent(s.buyboxRate * 100)})</span>
        </span>
      );
    case 'buyboxSharePct':
      // The market-level figure, beside the seller-level one. A seller can win 90% of their own
      // appearances and hold 2% of the brand; the two columns exist to make that visible.
      return (
        <span
          className={`tabular-nums${s.buyboxSharePct >= 50 ? ' text-(--color-warning)' : ''}`}
          title="Markanın kayıtlı bütün buybox anları içindeki payı"
        >
          {formatPercent(s.buyboxSharePct)}
        </span>
      );
    case 'cheapestCount':
      return (
        <span className="tabular-nums">
          {formatNumber(s.cheapestCount)}
          <span className="ml-1 text-xs text-(--color-muted)">({formatPercent(s.cheapestRate * 100)})</span>
        </span>
      );
    case 'deviation':
      if (s.avgDeviationPct === null) return '—';
      return (
        <span
          className={`tabular-nums${s.avgDeviationPct <= DEVIATION_ALERT_PCT ? ' font-medium text-(--color-warning)' : ''}`}
          title="Seçilen dönemde satıcının ürün bazındaki PSF sapmalarının ortalaması"
        >
          {s.avgDeviationPct > 0 ? '+' : ''}
          {formatPercent(s.avgDeviationPct)}
        </span>
      );
    case 'priceRange':
      return s.minPrice === null ? (
        '—'
      ) : (
        <span className="tabular-nums">
          {formatMoneyRange(BigInt(s.minPrice), s.maxPrice === null ? null : BigInt(s.maxPrice))}
        </span>
      );
    case 'firstSeenAt':
      // `≥`: the archive starts where it starts. A seller "first seen" on the window's opening
      // day may well have been there for a year before we looked.
      return (
        <>
          ≥ <Ago at={s.firstSeenAt} />
        </>
      );
    case 'lastSeenAt':
      return <Ago at={s.lastSeenAt} />;
    case 'identity':
      // One seller here; a ticked selection goes through _Seçilenlerin kimliğini çöz_ above the
      // table (2026-11-25), which walks the same resolution one seller at a time.
      return s.identity ? (
        <Button
          variant="ghost"
          size="sm"
          type="button"
          title={`Kimliği çözülmüş: ${s.identity.officialName ?? 'unvan okunamadı'}`}
          onClick={() => onResolveIdentity(s)}
        >
          ✓ Kimlik
        </Button>
      ) : (
        <Button
          variant="secondary"
          size="sm"
          type="button"
          disabled={s.presence?.status !== 'active'}
          title={
            s.presence?.status !== 'active' ? 'Güncel teklif doğrulanınca kimlik sorgulanabilir' : undefined
          }
          onClick={() => onResolveIdentity(s)}
        >
          Kimlik
        </Button>
      );
  }
}

/**
 * Markalarımı kimler satıyor — marka sahibinin denetim ekranı (doc 06 §12.4).
 *
 * `/competitors/sellers` ekranının marka tarafındaki karşılığı: o ekran "sattığımız ürünlerde
 * kiminle rekabet ediyoruz" sorusunu `listings` üzerinden yanıtlar, bu ekran "sahibi olduğumuz
 * markayı kim satıyor" sorusunu `tracked_products` üzerinden yanıtlar. Marka sahibinin o
 * pazaryerinde hiç listelemesi olmayabilir; iki soru bu yüzden ayrı.
 *
 * Satıcı kimliği ikisinde de aynı kayıttan gelir (`competitor_sellers`), yani bir operatörün
 * elle kurduğu bağ, grup ve not iki ekranda da aynı firmayı gösterir.
 *
 * Sayılar **tekliflerden** gelir: bir satıcının ürünü kaç kez listelediğini gösterir, kaç adet
 * sattığını değil. Hiçbir pazaryeri satış adedini vermez.
 */
export function BrandSellersClient() {
  const [range, setRange] = useState(() => recent());
  const { sinceMs, untilMs } = bounds(range);
  const [marketplaceCode, setMarketplaceCode] = useState('');
  const [offerFilter, setOfferFilter] = useState<OfferStatus | ''>('');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState(''); // '' | `group:<id>` | `brand:<id>`
  const [report, setReport] = useState<Report | null>(null);
  /** The seller whose identity panel is open, or `null`. One at a time — see the panel. */
  const [identitySeller, setIdentitySeller] = useState<Seller | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Ticked rows, by `marketplaceCode::sellerRef` — kept across pages, like Takip Edilen Ürünler. */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const requestId = useRef(0);
  const load = useCallback(() => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ sinceMs: String(sinceMs), untilMs: String(untilMs) });
    if (marketplaceCode) params.set('marketplaceCode', marketplaceCode);
    if (scope.startsWith('group:')) params.set('groupId', scope.slice('group:'.length));
    if (scope.startsWith('brand:')) params.set('watchedBrandId', scope.slice('brand:'.length));
    fetch(`/api/brand-reports/sellers?${params}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('Rapor yüklenemedi.'))))
      .then((data: Report) => {
        if (id === requestId.current) setReport(data);
      })
      .catch((e: Error) => {
        if (id === requestId.current) setError(e.message);
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false);
      });
  }, [untilMs, sinceMs, marketplaceCode, scope]);

  useEffect(load, [load]);
  useEffect(() => {
    setSelected(new Set());
    setFilter('all');
    setOfferFilter('');
  }, [sinceMs, untilMs, scope, marketplaceCode]);

  function changeSelection(keys: string[], checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const key of keys) {
        if (checked) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }

  /**
   * Queues one run for the ticked sellers and says what it did. The run is queued, not finished:
   * the operator is told where its progress is rather than shown a reload that changes nothing.
   */
  async function resolveSelected() {
    const sellers = [...selected].map((key) => {
      const at = key.indexOf('::');
      return { marketplaceCode: key.slice(0, at), sellerRef: key.slice(at + 2) };
    });
    if (sellers.length === 0) return;
    setBusy(true);
    setNotice(null);
    setActionError(null);
    try {
      const res = await fetch('/api/competitors/sellers/identity/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sellers }),
      });
      const data = (await res.json()) as {
        error?: string;
        queued?: number;
        alreadyResolved?: number;
        missing?: number;
        skipped?: number;
      };
      if (!res.ok) {
        setActionError(data.error ?? 'Kimlik çözümü kuyruğa alınamadı.');
        return;
      }
      setSelected(new Set());
      const queued = data.queued ?? 0;
      const parts = [
        queued > 0
          ? `${formatNumber(queued)} satıcının kimliği kuyruğa alındı; satıcılar sırayla, dakikada en fazla 6 sayfa okunarak çözülür.`
          : 'Kuyruğa alınacak satıcı kalmadı.',
      ];
      if ((data.alreadyResolved ?? 0) > 0) {
        parts.push(`${formatNumber(data.alreadyResolved ?? 0)} satıcının kimliği zaten çözülmüştü.`);
      }
      if (data.skipped)
        parts.push(`${formatNumber(data.skipped)} mağazada güncel teklif doğrulanamadı, sorgu yapılmadı.`);
      if ((data.missing ?? 0) > 0) parts.push(`${formatNumber(data.missing ?? 0)} satıcı bulunamadı.`);
      setNotice(parts.join(' '));
    } catch {
      setActionError('Kimlik çözümü kuyruğa alınamadı.');
    } finally {
      setBusy(false);
    }
  }

  /** Every identity resolved so far, as a CSV — read from what is stored, nothing is requested. */
  async function exportIdentities() {
    setActionError(null);
    try {
      const res = await fetch('/api/competitors/sellers/identity/export');
      if (!res.ok) throw new Error('export failed');
      const { identities } = (await res.json()) as { identities: StoredIdentity[] };
      if (identities.length === 0) {
        setNotice(null);
        setActionError('Henüz kimliği çözülmüş satıcı yok. Önce satıcıları seçip kimliklerini çözün.');
        return;
      }
      downloadCsv(
        'satici-kimlikleri.csv',
        identities.map((i) => ({
          Satıcı: i.sellerName,
          'Satıcı Kodu': i.sellerRef,
          Pazaryeri: labelOf(MARKETPLACE_LABELS, i.marketplaceCode),
          'Ticari Unvan': i.officialName ?? '',
          'Vergi / TC No': i.taxNumber ?? '',
          'Vergi Dairesi': i.taxOffice ?? '',
          'KEP Adresi': i.registeredEmailAddress ?? '',
          Adres: i.address ?? '',
          Şehir: i.cityName ?? '',
          Ülke: i.countryName ?? '',
          'Okunma Tarihi': formatDateTime(i.resolvedAt),
          'Okunduğu Sayfa': i.sourceUrl,
        })),
      );
    } catch {
      setActionError('Kimlikler indirilemedi.');
    }
  }

  const stores = report?.sellers ?? [];
  const passes = (s: Seller, kind: Filter): boolean => {
    switch (kind) {
      case 'all':
        return true;
      case 'unmatched':
        return !s.matchKind;
      case 'matched':
        return !!s.matchKind;
      case 'missing':
        return !s.identity?.officialName;
      case 'joined':
        return !!s.activity?.joined;
      case 'inactive':
        return !!s.activity?.inactive;
      default:
        return s.marketplaceCode === kind;
    }
  };
  const stats: [Filter, string][] = [
    ['all', 'Tüm mağazalar'],
    ['trendyol', 'Trendyol'],
    ['hepsiburada', 'Hepsiburada'],
    ['joined', 'Yeni satıcılar'],
    ['inactive', 'Pasife geçenler'],
    ['unmatched', 'Eşleşmeyenler'],
    ['missing', 'Kimliği eksik'],
  ];
  const companies = useMemo(() => {
    const groups = new Map<string, Seller[]>();
    for (const s of report?.sellers ?? []) {
      const key = (s.groupId && 'group:' + s.groupId) || s.autoKey || sellerKey(s);
      const group = groups.get(key) ?? [];
      group.push(s);
      groups.set(key, group);
    }
    const term = foldSearch(search.trim());
    return [...groups.values()]
      .filter(
        (group) =>
          !term ||
          group.some((s) =>
            foldSearch(
              [s.sellerName, s.sellerRef, s.identity?.officialName, s.vkn, s.groupName].join(' '),
            ).includes(term),
          ),
      )
      .flatMap((membersInGroup) => {
        const group = membersInGroup.filter(
          (s) => passes(s, filter) && (!offerFilter || (s.presence?.status ?? 'unknown') === offerFilter),
        );
        if (new Set(group.map((s) => s.marketplaceCode)).size < 2) return group;
        const members = [...group].sort(
          (a, b) => Number(b.marketplaceCode === 'trendyol') - Number(a.marketplaceCode === 'trendyol'),
        );
        return [{ ...members[0]!, members }];
      });
  }, [report, filter, search, offerFilter]);
  const picked = report?.sellers.filter((s) => selected.has(sellerKey(s))) ?? [];
  const ty = picked.find((s) => s.marketplaceCode === 'trendyol');
  const hb = picked.find((s) => s.marketplaceCode === 'hepsiburada');
  const paired =
    !!ty &&
    !!hb &&
    (ty.groupId ? ty.groupId === hb.groupId : !!ty.autoKey && !hb.groupId && hb.autoKey === ty.autoKey);
  async function matchSelected() {
    if (!ty || !hb || picked.length !== 2) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch('/api/brand-reports/sellers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ty: ty.sellerRef, hb: hb.sellerRef, action: paired ? 'unlink' : 'link' }),
      });
      if (!res.ok) throw Error((await res.json()).error ?? 'Eşleştirme kaydedilemedi.');
      setSelected(new Set());
      setSearch('');
      setFilter(paired ? 'unmatched' : 'matched');
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Eşleştirme kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  }
  const pagedCompanies = usePagedRows(companies, {
    resetKey: JSON.stringify([scope, marketplaceCode, sinceMs, untilMs, filter, search]),
  });
  const [sort, setSort] = useState<LaneSort | null>(null);
  function changeSort(next: LaneSort | null) {
    setSort(next);
    pagedCompanies.setPage(0);
  }
  function sellerCell(id: ColumnId, data: Seller, source?: Seller) {
    const draw = (s: Seller) =>
      renderSellerCell(
        id,
        s,
        setIdentitySeller,
        sinceMs,
        untilMs,
        scope.startsWith('brand:') ? scope.slice(6) : null,
        load,
      );
    const marker = (s: Seller) =>
      s === source
        ? {
            'data-sort-source': true,
            'data-market-tag':
              columnKind(id) === 'number'
                ? ({ trendyol: 'TY', hepsiburada: 'HB' } as Record<string, string>)[s.marketplaceCode]
                : undefined,
            className: sortCss.source,
            role: 'group',
            'aria-label': 'Sıralamayı belirleyen değer, ' + labelOf(MARKETPLACE_LABELS, s.marketplaceCode),
          }
        : undefined;
    if (!data.members) return source ? <div {...marker(data)}>{draw(data)}</div> : draw(data);
    if (id === 'officialName') {
      const titles = Array.from(new Set(data.members.map((m) => m.identity?.officialName).filter(Boolean)));
      return <div className="whitespace-normal break-words leading-snug">{titles.join(' / ') || '—'}</div>;
    }
    if (!splitColumn(id)) return draw(data);
    return (
      <div>
        {data.members.map((s) => (
          <div
            key={sellerKey(s)}
            {...marker(s)}
            style={{
              minHeight: 46,
              display: 'flex',
              alignItems: 'center',
              borderBottom: '1px solid var(--color-border)',
            }}
          >
            {id === 'marketplace' ? (
              <Link
                title={s.sellerName}
                className="inline-flex gap-1 items-center flex-wrap"
                href={sellerHref(s, sinceMs, untilMs, scope.startsWith('brand:') ? scope.slice(6) : null)}
              >
                {draw(s)}
                {s.sellerName !== data.sellerName && (
                  <span className="text-xs text-(--color-muted)">{s.sellerName}</span>
                )}
              </Link>
            ) : (
              draw(s)
            )}
          </div>
        ))}
      </div>
    );
  }

  /** Sellers averaging well under the market — the line a distributor reads first. */
  const belowMarket = (report?.sellers ?? []).filter(
    (s) => s.avgDeviationPct !== null && s.avgDeviationPct <= DEVIATION_ALERT_PCT,
  );
  /** Blocked *and* under the market — the pairing the audit is actually looking for. */
  const blockedAndCheap = belowMarket.filter((s) => s.verdict === 'blocked');

  /**
   * The seller holding the largest slice of the brand's buybox, named in the summary line.
   *
   * `null` when nobody holds a majority worth naming — under a fifth is a normal, fragmented
   * market, and calling out its leader would invent a finding out of an ordinary distribution.
   */
  const topShare = (report?.sellers ?? []).reduce<Seller | null>(
    (best, s) =>
      s.buyboxSharePct >= 20 && (best === null || s.buyboxSharePct > best.buyboxSharePct) ? s : best,
    null,
  );

  return (
    <div className="space-y-6">
      {/* The title stays "Markalarımı Kimler Satıyor" — the question the screen answers, and the
          name operators know it by; the menu item is "Marka Satıcıları". */}
      <PageHeader
        title="Markalarımı Kimler Satıyor"
        breadcrumb={[{ label: 'Marka Denetimi' }, { label: 'Marka Satıcıları' }]}
        help="Seçilen dönemde ürünleriniz için teklif veren satıcılar. Teklif sayısı bir satıcının kaç kez listelendiğini gösterir. Satış adedi bilinmez."
      />
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-(--color-border) bg-(--color-surface) p-4 shadow-(--shadow-card)">
        <label className="text-sm">
          <span className="mb-1 block text-(--color-muted)">Kapsam</span>
          {/* kit-exempt: scope options grouped in <optgroup>s, which the kit Select does not take */}
          <select
            className="h-9 rounded-lg border border-(--color-border) bg-(--color-surface) px-3 text-sm"
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          >
            <option value="">Tüm markalar</option>
            {(report?.groups ?? []).map((g) => (
              <optgroup key={g.id} label={g.name}>
                <option value={`group:${g.id}`}>{g.name} — tümü</option>
                {(report?.brands ?? [])
                  .filter((b) => b.groupId === g.id)
                  .map((b) => (
                    <option key={b.id} value={`brand:${b.id}`}>
                      {b.label} · {labelOf(MARKETPLACE_LABELS, b.marketplaceCode)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="text-sm">
          <span className="mb-1 block text-(--color-muted)">Dönem</span>
          <DateFilter range={range} onChange={setRange} />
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
        {report && (
          <div className="text-sm">
            <span
              className="mb-1 block text-(--color-muted)"
              title="Tüm aktif ürünlerin son kontrolleri esas alınır. Hata veya yetersiz veri varsa durum belirsizdir."
            >
              Güncel teklif durumu
            </span>
            <SegmentedFilter
              label="Güncel teklif durumu"
              value={offerFilter}
              onChange={(value) => {
                setOfferFilter(value);
                setSelected(new Set());
              }}
              options={[
                { value: '', label: 'Hepsi' },
                ...(Object.keys(statusLabels) as OfferStatus[]).map((value) => ({
                  value,
                  label:
                    statusLabels[value] +
                    ' (' +
                    formatNumber(stores.filter((s) => (s.presence?.status ?? 'unknown') === value).length) +
                    ')',
                })),
              ]}
            />
          </div>
        )}
      </div>

      {/* Loading and error never share a line (§3.2): the first request has nothing to fall back
          to, so it replaces the body outright and a failure carries the "Tekrar dene" retry every
          other screen in the baseline was missing. Once a report has arrived once, a later
          failure or refetch is shown *beside* the still-visible data instead (below). */}
      {!report && error && <ErrorState message={error} onRetry={load} />}
      {!report && !error && <LoadingState message="Rapor yükleniyor…" skeletonRows={4} />}

      {report && (
        <>
          <div
            className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7"
            aria-label="Satıcı göstergeleri"
          >
            {stats.map(([k, label]) => (
              <Button
                key={k}
                type="button"
                variant="secondary"
                title={
                  k === 'inactive'
                    ? 'Dönemde en az 24 saat satışta olan ve bugün aktif teklifi kalmadığı doğrulanan mağazalar'
                    : undefined
                }
                aria-pressed={filter === k}
                onClick={() => {
                  setFilter(filter === k ? 'all' : k);
                  setSearch('');
                  setSelected(new Set());
                }}
                className="!h-auto !min-w-0 !items-start !flex-col gap-1 !whitespace-normal !rounded-xl !p-3 text-left aria-pressed:!border-(--color-accent) aria-pressed:!bg-(--color-hover)"
              >
                <span className="text-xs text-(--color-muted)">{label}</span>
                <span
                  className={
                    'text-xl tabular-nums font-semibold ' +
                    (k === 'joined' ? 'text-(--color-ok)' : k === 'inactive' ? 'text-(--color-warning)' : '')
                  }
                >
                  {formatNumber(stores.filter((s) => passes(s, k)).length)}
                </span>
              </Button>
            ))}
          </div>
          {error && <StatusBanner ok={false} message={error} />}
          {loading && (
            <p aria-live="polite" className="text-sm text-(--color-muted)">
              Yenileniyor…
            </p>
          )}

          {/* One landmark for the whole results region (§3.7) — the summary banners and the table
              answer the same question ("bu markayı kim satıyor, ve dikkat gerektiren var mı"),
              so they share one `<section>` rather than each inventing its own heading. */}
          <Section id="sellers-heading" title="Satıcılar">
            <div className="space-y-4">
              {report.sellers.length === 0 && !loading && (
                <div className="rounded-xl border border-(--color-border) bg-(--color-surface) p-4 text-sm text-(--color-muted)">
                  Bu dönemde hiç teklif kaydı yok.{' '}
                  <Link className="underline" href="/jobs">
                    Ürün taramalarını kontrol edin
                  </Link>
                </div>
              )}

              {blockedAndCheap.length > 0 && (
                <div className="rounded-lg border border-(--color-danger-border) bg-(--color-danger-bg) p-3 text-sm">
                  <strong>
                    {formatNumber(blockedAndCheap.length)} yasaklı satıcının fiyatları ortalamada kart
                    PSF’sinin belirgin altında.
                  </strong>{' '}
                  {blockedAndCheap
                    .slice(0, 5)
                    .map((s) => `${s.sellerName || s.sellerRef} (${formatPercent(s.avgDeviationPct!)})`)
                    .join(' · ')}
                  {blockedAndCheap.length > 5 && ' …'}
                  {/* İki sütunu gözle çaprazlamak 80 satırda kaçırılır; ekran eşleşmeyi kendisi
                  söylüyor. Yeni bir olgu değil, aranan olgu. */}
                </div>
              )}

              {/*
            Markanın buybox'ı ne kadar tek elde toplanmış — bir marka sorumlusunun ilk sorduğu
            sayı. Payın neyin payı olduğu ve kimliksiz dilim burada açıkça yazılıyor: yoksa
            sütunlar %100'e tamamlanmıyor ve sayfada bunun bir açıklaması olmuyor.
          */}
              {report.buybox && report.buybox.totalLooks > 0 && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-(--color-border) bg-(--color-surface) px-4 py-3 text-sm">
                  {topShare && (
                    <span>
                      En yüksek buybox payı{' '}
                      <strong>
                        {topShare.sellerName || topShare.sellerRef} · {formatPercent(topShare.buyboxSharePct)}
                      </strong>
                      <Help
                        label="Buybox payı"
                        text="Satıcının öne çıktığı kayıtların toplam buybox kaydına oranı. Süreyle ağırlıklandırılmaz. Fiyatı sık değişen ürünler daha fazla kayıt oluşturabilir."
                      />
                    </span>
                  )}
                  <span className="text-(--color-muted)">
                    Bu dönemde {report.filters.watchedBrandId ? 'markanın' : 'izlenen markaların'}{' '}
                    {formatNumber(report.buybox.totalLooks)} buybox kaydı
                  </span>
                  {report.buybox.unidentifiedLooks > 0 && (
                    <span className="text-(--color-muted)">
                      {formatNumber(report.buybox.unidentifiedLooks)} kayıtta satıcı bilinmiyor
                    </span>
                  )}
                </div>
              )}

              {belowMarket.length > 0 && (
                <div className="rounded-lg border border-(--color-warning-border) bg-(--color-warning-bg) p-3 text-sm">
                  <strong>{formatNumber(belowMarket.length)}</strong> satıcının ürün fiyatları ortalamada kart
                  PSF’sinin en az %{Math.abs(DEVIATION_ALERT_PCT)} altında.{' '}
                  {belowMarket
                    .slice(0, 5)
                    .map((s) => `${s.sellerName || s.sellerRef} (${formatPercent(s.avgDeviationPct!)})`)
                    .join(' · ')}
                  {belowMarket.length > 5 && ' …'}
                  {/* Bir tespit değil, bakılacak yer. Bir satıcının piyasanın altında olması tek
                  başına bir ihlal değildir; yetkili olup olmadığı bilgisi Faz 5'te gelir. */}
                </div>
              )}

              {report.unidentifiedCount > 0 && (
                <div className="rounded-lg border border-(--color-warning-border) bg-(--color-warning-bg) p-3 text-sm">
                  Satıcı kodu bulunmayan <strong>{formatNumber(report.unidentifiedCount)} teklif</strong>{' '}
                  liste dışında kaldı.
                </div>
              )}

              {identitySeller && (
                <SellerIdentityPanel
                  key={`${identitySeller.marketplaceCode}::${identitySeller.sellerRef}`}
                  marketplaceCode={identitySeller.marketplaceCode}
                  sellerRef={identitySeller.sellerRef}
                  sellerName={identitySeller.sellerName}
                  canResolve={identitySeller.presence?.status === 'active'}
                  mersis={identitySeller.mersis}
                  onProfileSaved={() => {
                    setIdentitySeller(null);
                    load();
                  }}
                  onClose={() => setIdentitySeller(null)}
                />
              )}

              {notice && (
                <p role="status" aria-live="polite" className="text-sm text-(--color-accent)">
                  {notice} İlerlemesini{' '}
                  <Link href="/jobs" className="underline">
                    İşler
                  </Link>{' '}
                  ekranından izleyebilirsiniz.
                </p>
              )}
              {actionError && <StatusBanner ok={false} message={actionError} />}

              {selected.size > 0 && (
                <PermissionFieldset permission="catalogue.manage">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>{formatNumber(selected.size)} satıcı seçildi</span>
                    {picked.length === 2 && ty && hb && (
                      <span className="text-xs text-(--color-muted)">
                        {ty.sellerName} (Trendyol) · {hb.sellerName} (Hepsiburada)
                      </span>
                    )}
                    {picked.length === 2 && ty?.vkn && hb?.vkn && ty.vkn !== hb.vkn && !paired && (
                      <span role="alert" className="text-(--color-warning)">
                        VKN’ler farklı. Eşleştirmeden önce cari bilgilerini kontrol edin.
                      </span>
                    )}
                    {ty && hb && picked.length === 2 && selected.size === 2 && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => void matchSelected()}
                      >
                        {paired ? 'Eşleşmeyi kaldır' : 'Satıcı eşleştir'}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      type="button"
                      disabled={busy || selected.size > IDENTITY_BULK_MAX_SELLERS}
                      onClick={() => void resolveSelected()}
                      title="Seçilen satıcıların firma bilgilerini arka planda sırayla okur"
                    >
                      Seçilenlerin kimliğini çöz
                    </Button>
                    {selected.size > IDENTITY_BULK_MAX_SELLERS && (
                      <span className="text-xs text-(--color-warning)">
                        Tek seferde en fazla {IDENTITY_BULK_MAX_SELLERS} satıcı.
                      </span>
                    )}
                    <Button variant="ghost" size="sm" type="button" onClick={() => setSelected(new Set())}>
                      Seçimi temizle
                    </Button>
                  </div>
                </PermissionFieldset>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-60 flex-1">
                  <TextInput
                    aria-label="Satıcı veya cari ara"
                    value={search}
                    placeholder="Satıcı, cari adı veya VKN ara"
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  aria-pressed={filter === 'matched'}
                  onClick={() => {
                    setSelected(new Set());
                    setFilter(filter === 'matched' ? 'all' : 'matched');
                  }}
                >
                  {filter === 'matched' ? 'Tümünü göster' : 'Eşleşenler'}
                </Button>
                {!(ty && hb && selected.size === 2) && (
                  <PermissionFieldset permission="catalogue.manage">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setFilter('unmatched');
                        setSelected(new Set());
                        setSearch('');
                      }}
                    >
                      Satıcı eşleştir
                    </Button>
                  </PermissionFieldset>
                )}
                <Help
                  label="Satıcı eşleştirme ve durumlar"
                  text="Bir Trendyol ve bir Hepsiburada mağazası seçerek eşleştirin. Yeni satıcı dönem başında yokken sonunda aktiftir. Pasife geçenler dönem içinde en az 24 saat teklif veren ve bugün son başarılı kontrolde artık görünmeyen mağazalardır. İlk görülme, ilk kayıt zamanıdır. Piyasa sapması, dönem ortalamalarının kart PSF’sine göre farkıdır."
                />
                <Button variant="secondary" size="sm" type="button" onClick={() => void exportIdentities()}>
                  Kimlikleri Excel&apos;e aktar
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      'marka-saticilari.csv',
                      companies
                        .flatMap((c) => c.members ?? [c])
                        .map((s) => ({
                          Satıcı: s.sellerName,
                          'Cari adı': s.identity?.officialName ?? '',
                          'Güncel durum': statusLabels[s.presence?.status ?? 'unknown'],
                          'Güncel teklif':
                            s.presence?.status === 'unknown' ? '' : (s.presence?.offerCount ?? 0),
                          'Son teklif':
                            s.presence?.lastOfferAt == null ? '' : formatDateTime(s.presence.lastOfferAt),
                          'Dönem durumu': s.activity?.inactive
                            ? 'Pasife geçti'
                            : s.activity?.joined
                              ? 'Yeni'
                              : '',
                          'Satışta görüldüğü saat': s.activity
                            ? s.activity.hours.toLocaleString('tr-TR', { maximumFractionDigits: 2 })
                            : '',
                          Eşleşme: s.matchKind ? matchLabels[s.matchKind] : 'Eşleşmedi',
                          'Satıcı Kodu': s.sellerRef,
                          Pazaryeri: s.marketplaceCode,
                          Firma: s.groupName ?? '',
                          Ürün: s.productCount,
                          Teklif: s.observationCount,
                          Buybox: s.buyboxCount,
                          'Buybox %': (s.buyboxRate * 100).toFixed(1),
                          'Buybox Payı %': s.buyboxSharePct.toFixed(1),
                          'En Ucuz': s.cheapestCount,
                          'En Ucuz %': (s.cheapestRate * 100).toFixed(1),
                          'Piyasa Sapması %': s.avgDeviationPct?.toFixed(2) ?? '',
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

              {companies.length === 0 && stores.length > 0 && <p role="status">Filtreye uyan mağaza yok.</p>}
              {filter === 'unmatched' && (
                <span className="text-xs text-(--color-muted)" role="status">
                  Eşleştirmek için bir Trendyol ve bir Hepsiburada mağazası seçin.
                </span>
              )}
              <Selection.Provider value={{ selected, change: changeSelection }}>
                <NativeTable
                  name="Marka satıcıları"
                  gridId="brand-sellers"
                  sorting={{ sort, change: setSort }}
                  legacyKey="brandSellers.columns"
                  pagination={pagedCompanies}
                  pageSelection={(keys) => {
                    const page = new Set(keys);
                    const ids = companies
                      .filter((s) => page.has(sellerKey(s)))
                      .flatMap((s) => (s.members ?? [s]).map(sellerKey));
                    return (
                      <input
                        type="checkbox"
                        aria-label="Bu sayfadaki satıcıları seç"
                        disabled={!ids.length}
                        checked={ids.length > 0 && ids.every((k) => selected.has(k))}
                        onChange={(e) => changeSelection(ids, e.target.checked)}
                      />
                    );
                  }}
                >
                  <thead>
                    <tr>
                      <th aria-label="Seçim" />
                      <th data-column="logo" data-kind="none" style={{ width: 82 }}>
                        Logo
                      </th>
                      {COLUMN_DEFS.map(({ id, label, defaultWidth, hiddenByDefault }) => (
                        <th
                          key={id}
                          data-column={id}
                          data-kind={columnKind(id)}
                          data-hidden={id !== 'marketplace' && hiddenByDefault}
                          style={{
                            width:
                              id === 'verdict'
                                ? 220
                                : Math.max(defaultWidth ?? 150, splitColumn(id) ? 165 : 0),
                          }}
                        >
                          {splitColumn(id) ? (
                            <LaneSortHeader
                              id={id}
                              label={label}
                              extremes={extremes(id)}
                              sort={sort}
                              title={id === 'priceRange' ? 'Fiyat aralığı · Pazaryerinde alt fiyat' : label}
                              change={changeSort}
                            />
                          ) : (
                            label
                          )}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {companies.map((data) => (
                      <tr key={sellerKey(data)}>
                        <td>
                          <RowCheck data={data} />
                        </td>
                        <td>
                          <SellerLogo data={data} />
                        </td>
                        {COLUMN_DEFS.map(({ id }) => {
                          const raw = cellValue(id, data);
                          const sorting = sort?.id === id && splitColumn(id);
                          const source = sorting && sort.basis ? sortSource(id, data, sort.basis) : undefined;
                          const value =
                            data.members && columnKind(id) === 'text'
                              ? data.members.map((s) => cellValue(id, s)).join(' ')
                              : raw instanceof Date
                                ? raw.getTime()
                                : raw;
                          return (
                            <td
                              key={id}
                              data-value={value ?? ''}
                              data-sort-value={source?.value ?? (sorting ? '' : undefined)}
                            >
                              {sellerCell(id, data, source?.lane)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </NativeTable>
                <Pagination state={pagedCompanies} label="satıcı" />
              </Selection.Provider>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
