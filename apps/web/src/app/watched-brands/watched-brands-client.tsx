'use client';

import { Help } from '@/components/field-help';
import { NativeTable } from '@/components/native-table/native-table';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  ColumnMenu,
  ResizableTh,
  STICKY_HEAD,
  TableFrame,
  useColumnPrefs,
  type ColumnDef,
} from '@/components/table';
import {
  Ago,
  Button,
  buttonClass,
  Chip,
  ConfirmButton,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  PageHeader,
  Section,
  Select,
  StatusBanner,
  TextInput,
} from '@/components/ui';
import { useConfirm } from '@/components/confirm-dialog';
import { downloadCsv } from '@/lib/csv';
import { formatDateTime, formatNumber } from '@/lib/format';
import { labelOf, MARKETPLACE_LABELS } from '@/lib/labels';
import { PermissionFieldset } from '@/lib/permissions';

interface WatchedBrand {
  id: string;
  marketplaceCode: string;
  label: string;
  brandRef: string | null;
  searchTerm: string | null;
  isActive: boolean;
  lastSweptAt: number | null;
  lastSweepProductCount: number | null;
  productCount: number;
  unratedCount: number;
  activeUnratedCount: number;
  /**
   * `false` ise rakip marka: aynı süpürme ve derin tarama çalışır, ama denetim bulgusu
   * üretilmez — "yetkili satıcı" bizim markamız hakkında bir ifadedir.
   */
  isOwnBrand: boolean;
  /** Son başarılı bakışta hiç satıcısı olmayan ürünler — kaybedilen raf. */
  noSellerCount: number;
  /** Henüz başarılı bakış yapılmamış ürünler. "Satıcısız" değil, "bilinmiyor". */
  neverLookedCount: number;
  suggestedBrandRef: { ref: string; share: number } | null;
  /** Approximate minutes a whole-brand seller scan takes at the scrape rate (review 2026-11-25 O17). */
  deepScanMinutes?: number;
}

interface PruneSuggestion {
  watchedBrandId: string;
  marketplaceCode: string;
  label: string;
  productCount: number;
  unratedCount: number;
  share: number;
  currentScanMinutes: number;
  prunedScanMinutes: number;
}

function suggestionName(suggestion: PruneSuggestion) {
  return `${suggestion.label} · ${labelOf(MARKETPLACE_LABELS, suggestion.marketplaceCode)}`;
}

interface WatchedBrandGroup {
  id: string;
  name: string;
  note: string | null;
  brands: WatchedBrand[];
}

type ColumnId =
  'brand' | 'marketplace' | 'selectors' | 'type' | 'products' | 'noSeller' | 'lastSwept' | 'status';

const COLUMN_DEFS: ColumnDef<ColumnId>[] = [
  { id: 'brand', label: 'Marka', defaultWidth: 160 },
  { id: 'marketplace', label: 'Pazaryeri', defaultWidth: 100 },
  { id: 'selectors', label: 'Nasıl aranıyor', defaultWidth: 200 },
  { id: 'type', label: 'Tür', defaultWidth: 90 },
  { id: 'products', label: 'Ürün', defaultWidth: 150 },
  { id: 'noSeller', label: 'Satıcısız', defaultWidth: 170 },
  { id: 'lastSwept', label: 'Son Tarama', defaultWidth: 120 },
  { id: 'status', label: 'Durum', defaultWidth: 110 },
];

const COLUMN_LABEL = new Map(COLUMN_DEFS.map((d) => [d.id, d.label]));

/**
 * İzlenen markalar — marka sahibi denetim modülünün kayıt ekranı (api-references §1.7).
 *
 * `/brands` ekranıyla karıştırılmamalı: orası **bizim sattığımız** ilanlardan türeyen marka
 * taksonomisi. Burası çoğunlukla satmadığımız, marka sahibi olarak izlediğimiz ürünler.
 *
 * Tarama bu ekrandan başlatılır ama burada çalışmaz — `job_queue`'ya bir satır yazılır ve
 * ilerleme İşler ekranında görünür. Büyük bir markanın taraması dakikalar sürer; bir HTTP
 * isteğinde beklemek anlamsız olurdu.
 *
 * **"Şimdi tara" iki iştir** (operatör talebi, 2026-09-08): önce marka kataloğu gezilir
 * (`SweepBrandCatalogue` — hangi ürünler var), sonra bulunan **her ürünün satıcıları** tek tek
 * okunur (`ScrapeBrandSellers`, doc 07 §7.3). Yalnız katalog taraması satıcı/buybox verisi
 * getirmez; o veri normalde `ScrapeCompetitors`'ın saatlik rotasyonundan gelir ve yeni eklenen
 * bir markanın tüm ürünlerine ulaşması yarım günü bulur. İkinci yarı ürün başına bir sayfa
 * okuduğu için 5.000 ürünlük bir markada saatler sürer — bu yüzden onay istenir ve yalnızca
 * katalog isteyenler için ayrı bir düğme bırakılır.
 *
 * IA (doc 15 §6, Phase 2.7): bu ekranın görevi çoğunlukla izleme/kayıt — "hangi markaları
 * izliyorum, taramalar sağlıklı mı?" — ekleme değil. O yüzden marka/grup ekleme formu
 * varsayılan olarak kapalı tutulur (ilk ziyarette hiç grup yoksa otomatik açılır) ve asıl
 * grid en üstte kalır.
 */
export function WatchedBrandsClient() {
  const { ask, notify, dialog } = useConfirm();
  const [groups, setGroups] = useState<WatchedBrandGroup[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pruneSuggestions, setPruneSuggestions] = useState<PruneSuggestion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAddForms, setShowAddForms] = useState(false);
  const autoOpenedRef = useRef(false);

  const [groupName, setGroupName] = useState('');
  const [brandGroupId, setBrandGroupId] = useState('');
  const [brandLabel, setBrandLabel] = useState('');
  const [brandMarketplace, setBrandMarketplace] = useState('trendyol');
  const [brandRef, setBrandRef] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  // Review 2026-11-25 O16: the add form had no way to say "a rival's brand", and said nothing on success.
  const [brandKind, setBrandKind] = useState<'own' | 'rival'>('own');
  const [success, setSuccess] = useState<string | null>(null);

  const columns = useColumnPrefs<ColumnId>('watchedBrands.columns', COLUMN_DEFS);

  function load() {
    setLoadError(null);
    fetch('/api/watched-brands')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { groups: WatchedBrandGroup[] }) => {
        setGroups(d.groups);
        // Keep the brand form pointed at a group that still exists, so the form does not
        // silently target a deleted one after a reload.
        setBrandGroupId((current) =>
          d.groups.some((g) => g.id === current) ? current : (d.groups[0]?.id ?? ''),
        );
        // First-visit convenience: with nothing watched yet, the add form *is* the task, so
        // open it once automatically. A later reload with rows already present never reopens
        // it — the operator's own collapse/expand choice is respected from then on.
        if (!autoOpenedRef.current) {
          autoOpenedRef.current = true;
          if (d.groups.length === 0) setShowAddForms(true);
        }
      })
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)));
    // Reporting-only supporting data (§2 rule: never let a failure reach a pricing decision, and
    // by extension never let this secondary panel's failure block the primary registry above).
    fetch('/api/tracked-products/prune-suggestion')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { suggestions: PruneSuggestion[] }) => setPruneSuggestions(d.suggestions))
      .catch(() => setPruneSuggestions([]));
  }
  useEffect(load, []);

  async function request(method: string, url: string, body: unknown): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) return true;
      const data = (await res.json()) as { error?: string };
      setError(data.error ?? 'İşlem başarısız.');
      return false;
    } finally {
      setBusy(false);
    }
  }
  const post = (url: string, body: unknown) => request('POST', url, body);
  const patch = (url: string, body: unknown) => request('PATCH', url, body);

  async function addGroup() {
    if (await post('/api/watched-brands/groups', { name: groupName })) {
      setGroupName('');
      load();
    }
  }

  async function addBrand() {
    const ok = await post('/api/watched-brands', {
      groupId: brandGroupId,
      marketplaceCode: brandMarketplace,
      label: brandLabel,
      brandRef,
      searchTerm,
      isOwnBrand: brandKind === 'own',
    });
    if (ok) {
      setSuccess(
        `${brandLabel.trim()} eklendi. Ürünlerini bulmak için satırındaki Şimdi tara'ya basın; günlük katalog taraması da kendiliğinden bulur.`,
      );
      setBrandKind('own');
      setBrandLabel('');
      setBrandRef('');
      setSearchTerm('');
      load();
    }
  }

  async function sweepNow(brand: WatchedBrand, withSellers: boolean) {
    if (await post(`/api/watched-brands/${brand.id}/sweep`, { withSellers })) {
      setError(null);
      await notify({
        title: 'Tarama kuyruğa alındı',
        message: withSellers
          ? `${brand.label} taraması kuyruğa alındı: önce katalog, ardından bulunan her ürünün satıcıları taranacak. Ürün başına bir sayfa okunduğu için bu iş saatler sürebilir; ilerlemeyi İşler ekranından izleyebilirsiniz.`
          : `${brand.label} katalog taraması kuyruğa alındı (satıcı verisi toplanmayacak). İlerlemeyi İşler ekranından izleyebilirsiniz.`,
      });
    }
  }

  async function applySuggestedRef(brand: WatchedBrand) {
    if (!brand.suggestedBrandRef) return;
    if (await patch(`/api/watched-brands/${brand.id}`, { brandRef: brand.suggestedBrandRef.ref })) load();
  }

  /**
   * Flips a brand between "ours" and "a competitor's".
   *
   * It is a two-state control rather than a setting buried in an edit form because it changes
   * what the brand *is for*: a competitor's brand is swept and priced but never audited, so
   * turning this off silently stops findings — which the operator must be able to see they did.
   * That is also why the JSX wraps this in `ConfirmButton` with `requireConfirm` only for the
   * "bizim" → "rakip" direction (§3.6): the reverse direction only *starts* producing findings,
   * which is not a risk worth a dialog.
   */
  async function toggleOwnBrand(brand: WatchedBrand) {
    if (await patch(`/api/watched-brands/${brand.id}`, { isOwnBrand: !brand.isOwnBrand })) load();
  }

  async function toggleActive(brand: WatchedBrand) {
    if (await patch(`/api/watched-brands/${brand.id}`, { isActive: !brand.isActive })) load();
  }

  /**
   * Deactivates the brand's never-rated products.
   *
   * Deactivation, not deletion: "the marketplace has never recorded a rating" is a proxy for
   * "nobody buys this", not proof of it. The rows and their history stay, and the grid's
   * "Sürdür" button puts any of them back.
   *
   * The confirmation text names an exact count fetched just before asking, so it cannot use the
   * static `ConfirmButton` — the message depends on a request that has to run first.
   */
  async function pruneUnrated(suggestion: PruneSuggestion) {
    setBusy(true);
    setError(null);
    setSuccess(null);
    const name = suggestionName(suggestion);
    try {
      const res = await fetch('/api/tracked-products/prune-suggestion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ watchedBrandId: suggestion.watchedBrandId }),
      });
      const data = (await res.json()) as { ids?: string[]; total?: number; error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Öneri hesaplanamadı.');
        return;
      }
      const { ids, total } = data;
      if (!Array.isArray(ids) || typeof total !== 'number') {
        setError('Duraklatılacak ürünler okunamadı. Tekrar deneyin.');
        return;
      }
      if (ids.length === 0) {
        setSuccess(`${name} · Duraklatılacak ürün kalmadı.`);
        load();
        return;
      }
      const remaining = total - ids.length;
      const more = remaining > 0 ? ` Kalan ${formatNumber(remaining)} ürün için tekrar çalıştırabilirsiniz.` : '';
      if (
        !(await ask({
          title: 'Ürünler duraklatılsın mı?',
          confirmLabel: 'Duraklat',
          message: `${name}\n\nDeğerlendirmesi olmayan ${formatNumber(ids.length)} ürün duraklatılacak.${more}\n\nÜrünler listede kalır. Taramayı Takip Edilen Ürünler ekranından sürdürebilirsiniz.`,
        }))
      ) {
        return;
      }

      const patchRes = await fetch('/api/tracked-products', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, isActive: false }),
      });
      if (!patchRes.ok) {
        const patchData = (await patchRes.json()) as { error?: string };
        setError(patchData.error ?? 'Duraklatma başarısız.');
        return;
      }
      setSuccess(`${name} · ${formatNumber(ids.length)} ürün duraklatıldı.${more}`);
      load();
    } catch {
      setError('Duraklatma sonucu alınamadı. Ürünlerin durumunu kontrol edip tekrar deneyin.');
      load();
    } finally {
      setBusy(false);
    }
  }

  /**
   * Asks, with the products as an explicit choice (review 2026-11-25 Y12). Off by default: the
   * products of a brand removed by mistake are history somebody may still want. Linked cards and
   * favourites are kept by the server either way.
   */
  async function removeBrand(brand: WatchedBrand) {
    const choice = { withProducts: false };
    const confirmed = await ask({
      title: 'Marka kaldırılsın mı?',
      confirmLabel: 'Kaldır',
      tone: 'danger',
      message: (
        <div className="space-y-3">
          <p>{brand.label} markası izleme listesinden çıkarılacak.</p>
          {brand.productCount > 0 && (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                onChange={(e) => {
                  choice.withProducts = e.target.checked;
                }}
              />
              <span>
                Bulduğu {formatNumber(brand.productCount)} ürünü de sil
                <span className="block text-xs text-(--color-muted)">
                  Ürünler ve geçmişleri silinir. Stok ürününe bağlı kartlar ve favoriler silinmez. İşaretlemezseniz
                  ürünler takipte kalır, yalnız marka bağlantısı kalkar.
                </span>
              </span>
            </label>
          )}
        </div>
      ),
    });
    if (!confirmed) return;
    const url = `/api/watched-brands/${brand.id}${choice.withProducts ? '?withProducts=1' : ''}`;
    if (await request('DELETE', url, {})) load();
  }

  async function removeGroup(group: WatchedBrandGroup) {
    if (await request('DELETE', `/api/watched-brands/groups?id=${encodeURIComponent(group.id)}`, {})) {
      load();
    }
  }

  function renderCell(id: ColumnId, brand: WatchedBrand): React.ReactNode {
    switch (id) {
      case 'brand':
        // The brand's own products, already filtered — this screen counts them but cannot show
        // them, and the count is exactly the number an operator wants to click through.
        // `/tracked-products` seeds its brand filter from this query parameter.
        return (
          <Link
            href={`/tracked-products?watchedBrandId=${encodeURIComponent(brand.id)}`}
            title={`${brand.label} markasının takip edilen ürünlerini aç`}
            className="font-medium text-(--color-accent) hover:underline"
          >
            {brand.label}
          </Link>
        );
      case 'marketplace':
        return labelOf(MARKETPLACE_LABELS, brand.marketplaceCode);
      case 'selectors':
        return (
          <div className="flex flex-col gap-0.5 text-xs">
            {brand.brandRef && <span>marka id: {brand.brandRef}</span>}
            {brand.searchTerm && <span>arama: {brand.searchTerm}</span>}
            {brand.suggestedBrandRef && (
              <PermissionFieldset permission="catalogue.manage">
              <Button
                variant="ghost"
                size="sm"
                type="button"
                disabled={busy}
                onClick={() => void applySuggestedRef(brand)}
                className="justify-start px-0! text-(--color-link)!"
                title={`Ürünlerin %${Math.round(brand.suggestedBrandRef.share * 100)}'i bu marka id'sini taşıyor`}
              >
                + marka id {brand.suggestedBrandRef.ref} ekle
              </Button>
              </PermissionFieldset>
            )}
          </div>
        );
      case 'type':
        return (
          <PermissionFieldset permission="catalogue.manage">
          <ConfirmButton
            requireConfirm={brand.isOwnBrand}
            confirmMessage={`${brand.label} rakip marka olarak işaretlenecek — bundan sonra denetim bulgusu üretilmeyecek. Emin misiniz?`}
            onConfirmed={() => void toggleOwnBrand(brand)}
            disabled={busy}
            title={
              brand.isOwnBrand
                ? 'Bizim markamız — denetim bulguları üretilir. Değiştirmek için tıklayın.'
                : 'Rakip marka — sadece fiyat karşılaştırması, denetim bulgusu üretilmez. Değiştirmek için tıklayın.'
            }
          >
            <Chip tone={brand.isOwnBrand ? 'ok' : 'neutral'}>
              {brand.isOwnBrand ? 'bizim' : 'rakip'}
              {/* A chip that is a button says so (review 2026-11-25 O16). */}
              <span aria-hidden="true" className="ml-1 opacity-60">⇄</span>
            </Chip>
          </ConfirmButton>
          </PermissionFieldset>
        );
      case 'products':
        return (
          <>
            {/* includeNoSeller: these counts include cards nobody sells, which Takip Edilen Ürünler hides by default (2026-11-08). */}
            <Link
              href={`/tracked-products?watchedBrandId=${encodeURIComponent(brand.id)}&includeNoSeller=true`}
              className="text-(--color-accent) hover:underline"
            >
              {formatNumber(brand.productCount)}
            </Link>
            {brand.unratedCount > 0 && (
              <Link
                href={`/tracked-products?watchedBrandId=${encodeURIComponent(brand.id)}&unratedOnly=true&includeNoSeller=true`}
                className="ml-1 text-xs text-(--color-muted) hover:text-(--color-accent) hover:underline"
                title="Duraklatılanlar dahil, değerlendirmesi olmayan tüm ürünleri göster"
              >
                ({formatNumber(brand.unratedCount)} değerlendirmesiz)
                {brand.activeUnratedCount < brand.unratedCount && (
                  <span className="block text-xs">
                    {formatNumber(brand.unratedCount - brand.activeUnratedCount)} tanesi duraklatıldı
                  </span>
                )}
              </Link>
            )}
          </>
        );
      case 'noSeller':
        // Kaybedilen raf. Sayı bir link, çünkü bir marka sorumlusunun bu sayıyla yapacağı ilk
        // şey satırları açmaktır. "Henüz bakılmadı" yanında duruyor: ilk turunu tamamlamamış bir
        // markada satıcısız sayısı tek başına yanıltıcıdır.
        return (
          <>
            {brand.noSellerCount > 0 ? (
              <Link
                href={`/tracked-products?watchedBrandId=${encodeURIComponent(brand.id)}&noSellerOnly=true`}
                className="text-(--color-warning) hover:underline"
                title="Son başarılı bakışta bu ürünleri satan kimse yoktu"
              >
                {formatNumber(brand.noSellerCount)}
              </Link>
            ) : (
              <span className="text-(--color-muted)">0</span>
            )}
            {brand.neverLookedCount > 0 && (
              <span
                className="ml-1 text-xs text-(--color-muted)"
                title="Derin tarama bu ürünlere henüz ulaşmadı — satıcısız değil, bilinmiyor"
              >
                (+{formatNumber(brand.neverLookedCount)} bakılmadı)
              </span>
            )}
          </>
        );
      case 'lastSwept':
        return <Ago at={brand.lastSweptAt} never="henüz taranmadı" />;
      case 'status':
        return (
          // kit-exempt: the status chip itself is the toggle — a word-carrying state, not a button label
          <PermissionFieldset permission="catalogue.manage">
          <button
            type="button"
            disabled={busy}
            onClick={() => void toggleActive(brand)}
            className="disabled:opacity-40"
            title={brand.isActive ? 'Duraklatmak için tıklayın' : 'Sürdürmek için tıklayın'}
          >
            <Chip tone={brand.isActive ? 'ok' : 'neutral'}>
              {brand.isActive ? 'aktif' : 'duraklatıldı'}
              <span aria-hidden="true" className="ml-1 opacity-60">⇄</span>
            </Chip>
          </button>
          </PermissionFieldset>
        );
      default:
        return null;
    }
  }

  if (groups === null && loadError) {
    return <ErrorState message={loadError} onRetry={load} />;
  }
  if (groups === null) {
    return <LoadingState message="Markalar yükleniyor…" skeletonRows={3} />;
  }

  const allBrands = groups.flatMap((g) => g.brands.map((b) => ({ group: g.name, brand: b })));
  const visibleColumnIds = columns.order.filter((id) => columns.isVisible(id));

  return (
    <div className="space-y-4">
      {dialog}
      <PageHeader
        title="İzlenen Markalar"
        breadcrumb={[{ label: 'Marka Denetimi' }, { label: 'İzlenen Markalar' }]}
        help="Marka kodu, pazaryerinin o markaya bağladığı ürünleri getirir. Arama terimi farklı sonuçlar da bulabilir. İkisini birlikte kullanarak eksikleri görebilirsiniz."
        action={
          <Button
            type="button"
            variant="secondary"
            disabled={allBrands.length === 0}
            onClick={() =>
              downloadCsv(
                'izlenen-markalar.csv',
                allBrands.map(({ group, brand }) => ({
                  Grup: group,
                  Marka: brand.label,
                  Pazaryeri: brand.marketplaceCode,
                  'Marka Id': brand.brandRef ?? '',
                  'Arama Terimi': brand.searchTerm ?? '',
                  Aktif: brand.isActive ? 'evet' : 'hayır',
                  Ürün: brand.productCount,
                  'Değerlendirmesi Yok': brand.unratedCount,
                  Tür: brand.isOwnBrand ? 'bizim' : 'rakip',
                  Satıcısız: brand.noSellerCount,
                  Bakılmadı: brand.neverLookedCount,
                  'Son Tarama': brand.lastSweptAt ? formatDateTime(brand.lastSweptAt) : '',
                })),
              )
            }
          >
            Excel&apos;e Aktar
          </Button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <ColumnMenu defs={COLUMN_DEFS} prefs={columns} />
        <Button type="button" variant="secondary" onClick={() => setShowAddForms((v) => !v)}>
          {showAddForms ? 'Ekleme formunu gizle' : 'Marka veya grup ekle'}
        </Button>
      </div>

      <PermissionFieldset permission="catalogue.manage">
      {showAddForms && (
        <Section id="watched-brands-add" title="Marka veya grup ekle" card>
          <div className="space-y-2">
            {/* ---- grup ekle ---- */}
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-(--color-border) bg-(--color-bg) p-3">
              <Field label="Yeni marka grubu" help="Aynı firmaya ait markaları tek grupta toplayabilirsiniz. Grup düzeyinde satıcı politikası da tanımlayabilirsiniz.">
                <TextInput
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="Örn. Mars"
                  className="w-64"
                />
              </Field>
              <Button
                type="button"
                variant="secondary"
                disabled={busy || !groupName.trim()}
                onClick={() => void addGroup()}
              >
                Grup Ekle
              </Button>
            </div>

            {/* ---- marka ekle ---- */}
            {groups.length > 0 && (
              <div className="flex flex-wrap items-end gap-2 rounded-lg border border-(--color-border) bg-(--color-bg) p-3">
                <Field label="Grup">
                  <Select
                    value={brandGroupId}
                    onChange={(e) => setBrandGroupId(e.target.value)}
                    options={groups.map((g) => ({ value: g.id, label: g.name }))}
                    className="w-40"
                  />
                </Field>
                <Field label="Pazaryeri">
                  <Select
                    value={brandMarketplace}
                    onChange={(e) => setBrandMarketplace(e.target.value)}
                    options={[
                      { value: 'trendyol', label: 'Trendyol' },
                      { value: 'hepsiburada', label: 'Hepsiburada' },
                    ]}
                    className="w-32"
                  />
                </Field>
                <Field label="Marka adı">
                  <TextInput
                    value={brandLabel}
                    onChange={(e) => setBrandLabel(e.target.value)}
                    placeholder="Whiskas"
                    className="w-40"
                  />
                </Field>
                <Field label="Arama terimi" help="Pazaryerinde aranacak kelime. Marka kodu olmadan da kullanabilirsiniz.">
                  <TextInput
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="whiskas"
                    className="w-40"
                  />
                </Field>
                <Field label="Tür" help="Kendi markalarınız için denetim yapılır. Rakip markalar fiyat karşılaştırmasında kullanılır.">
                  <Select
                    value={brandKind}
                    onChange={(e) => setBrandKind(e.target.value as 'own' | 'rival')}
                    options={[
                      { value: 'own', label: 'Bizim marka' },
                      { value: 'rival', label: 'Rakip marka' },
                    ]}
                    className="w-36"
                  />
                </Field>
                <Field
                  label="Marka kodu (isteğe bağlı)"
                  help={brandMarketplace === 'hepsiburada'
                    ? 'Marka sayfasının adresindeki kısa adı girin. Örneğin hepsiburada.com/acana için acana yazın. Arama terimi de gereklidir.'
                    : 'Trendyol adresindeki wb numarasıdır. Bilmiyorsanız boş bırakın. İlk taramadan sonra öneri görebilirsiniz.'}
                >
                  <TextInput
                    value={brandRef}
                    onChange={(e) => setBrandRef(e.target.value)}
                    placeholder={brandMarketplace === 'hepsiburada' ? 'acana' : '104703'}
                    className="w-32"
                  />
                </Field>
                <Button
                  type="button"
                  disabled={busy || !brandLabel.trim() || (!searchTerm.trim() && !brandRef.trim())}
                  onClick={() => void addBrand()}
                >
                  Marka Ekle
                </Button>
              </div>
            )}
          </div>
        </Section>
      )}
      </PermissionFieldset>

      {error && <StatusBanner ok={false} message={error} />}
      {success && !error && <StatusBanner ok message={success} />}

      {pruneSuggestions.length > 0 && (
        <Section id="watched-brands-prune" title="Değerlendirme almayan ürünler" help="Henüz yorum veya puan almamış ürünler satışta olabilir. Bu ürünleri duraklatmak tarama süresini kısaltabilir.">
          <div className="space-y-2 rounded-xl border border-(--color-warning-border) bg-(--color-warning-bg) p-4">
            <ul className="space-y-1 text-sm">
              {pruneSuggestions.map((suggestion) => (
                <li key={suggestion.watchedBrandId} className="flex flex-wrap items-center gap-2">
                  <span id={`prune-brand-${suggestion.watchedBrandId}`} className="inline-flex items-center gap-2">
                    <span className="font-medium">{suggestion.label}</span>{' '}
                    <Chip tone="neutral">{labelOf(MARKETPLACE_LABELS, suggestion.marketplaceCode)}</Chip>
                  </span>
                  <span>
                    {formatNumber(suggestion.productCount)} aktif üründen{' '}
                    <strong>{formatNumber(suggestion.unratedCount)}</strong> tanesinin (%
                    {Math.round(suggestion.share * 100)}) hiç değerlendirmesi yok
                  </span>
                  <span className="text-xs text-(--color-muted)">
                    · Tahmini tarama süresi {suggestion.currentScanMinutes} dk → {suggestion.prunedScanMinutes} dk
                  </span>
                  <PermissionFieldset permission="catalogue.manage">
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      aria-describedby={`prune-brand-${suggestion.watchedBrandId}`}
                      disabled={busy}
                      onClick={() => void pruneUnrated(suggestion)}
                    >
                      Değerlendirmesi olmayanları duraklat
                    </Button>
                  </PermissionFieldset>
                </li>
              ))}
            </ul>
          </div>
        </Section>
      )}

      {groups.map((group) => (
        <Section
          key={group.id}
          id={`watched-brand-group-${group.id}`}
          title={group.name}
          action={
            <PermissionFieldset permission="catalogue.manage">
            <ConfirmButton
              requireConfirm
              confirmTone="danger"
              confirmMessage={`${group.name} grubunu ve altındaki ${group.brands.length} markayı sil?`}
              onConfirmed={() => void removeGroup(group)}
              disabled={busy}
              className={`${buttonClass('ghost', 'sm')} hover:text-(--color-danger)`}
            >
              Grubu sil
            </ConfirmButton>
            </PermissionFieldset>
          }
        >
          <TableFrame maxHeight="none">
            <NativeTable gridId="watched-brands-client-1">
              <thead
                className={`${STICKY_HEAD} bg-(--color-hover) text-left text-xs uppercase text-(--color-muted)`}
              >
                <tr>
                  {visibleColumnIds.map((id) => (
                    <ResizableTh
                      key={id}
                      id={id}
                      prefs={columns}
                      className={`px-2 py-2 ${id === 'brand' ? 'sticky left-0 z-[2] bg-(--color-hover)' : ''}`}
                    >
                      {COLUMN_LABEL.get(id)}
                      { id === 'noSeller' && <Help label="Satıcısız" text="Son taramada teklif bulunmayan kartlar. Henüz kontrol edilmeyen kartlar ayrı gösterilir." /> }
                    </ResizableTh>
                  ))}
                  <th className="sticky right-0 z-[2] bg-(--color-hover) px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-(--color-border)">
                {group.brands.map((brand) => (
                  <tr key={brand.id}>
                    {/* Name and actions stay put on a narrow screen (review 2026-11-25 O16): scrolled
                        to the buttons, the row no longer said which brand they would act on. */}
                    {visibleColumnIds.map((id) => (
                      <td
                        key={id}
                        className={`px-2 py-1 ${id === 'brand' ? 'sticky left-0 z-[1] bg-(--color-surface)' : ''}`}
                      >
                        {renderCell(id, brand)}
                      </td>
                    ))}
                    <td className="sticky right-0 z-[1] bg-(--color-surface) px-2 py-1 text-right whitespace-nowrap">
                      {/* §3.6: onay, geri alınamadığı için değil — pazaryerine binlerce istek
                          gönderdiği için. Mesaj kaç ürünün okunacağını adıyla söyler. */}
                      <PermissionFieldset permission="catalogue.manage">
                      <ConfirmButton
                        requireConfirm
                        confirmMessage={`${brand.label}: önce katalog taranacak, ardından bulunan her ürünün satıcıları tek tek okunacak.

${
  // Review 2026-11-25 O17: "Şu an 0 ürün kayıtlı" read as "this brand has no products" before
  // the first sweep, which then found 737.
  brand.productCount === 0
    ? 'Bu marka henüz hiç taranmadı; ürün sayısı katalog taraması bitince belli olur. Ürün başına bir sayfa okunur, bu yüzden satıcı taraması büyük bir markada saatler sürebilir ve arka planda çalışır.'
    : `Şu an ${formatNumber(brand.productCount)} ürün kayıtlı; ürün başına bir sayfa okunur, bu yüzden satıcı taraması yaklaşık ${formatNumber(brand.deepScanMinutes ?? 0)} dk sürer ve arka planda çalışır.`
}

Başlatılsın mı?`}
                        onConfirmed={() => void sweepNow(brand, true)}
                        disabled={busy}
                        className={`mr-2 ${buttonClass('secondary', 'sm')}`}
                      >
                        Şimdi tara
                      </ConfirmButton>
                      {/* Ucuz yarı, tek tıkla: katalog taraması 24 üründe bir sayfa okur ve
                          hiçbir satıcı isteği göndermez. */}
                      <Button
                        variant="ghost"
                        size="sm"
                        type="button"
                        disabled={busy}
                        onClick={() => void sweepNow(brand, false)}
                        title="Yalnızca katalog: hangi ürünler var? Satıcı/buybox verisi toplanmaz."
                        className="mr-2"
                      >
                        Sadece katalog
                      </Button>
                      {/* kit-exempt: opens removeBrand's own dialog, which carries the products choice */}
                      <button
                        type="button"
                        onClick={() => void removeBrand(brand)}
                        disabled={busy}
                        className={`${buttonClass('ghost', 'sm')} hover:text-(--color-danger)`}
                      >
                        Kaldır
                      </button>
                      </PermissionFieldset>
                    </td>
                  </tr>
                ))}
                {group.brands.length === 0 && (
                  <tr>
                    <td
                      colSpan={visibleColumnIds.length + 1}
                      className="px-2 py-4 text-center text-(--color-muted)"
                    >
                      Bu grupta henüz marka yok.
                    </td>
                  </tr>
                )}
              </tbody>
            </NativeTable>
          </TableFrame>
        </Section>
      ))}

      {groups.length === 0 && (
        <EmptyState
          message="Henüz marka grubu yok."
          reason="Bir marka izlemeye başlamak için önce bir grup ekleyin — Mars, Royal Canin gibi."
          action={
            !showAddForms && (
              <Button type="button" onClick={() => setShowAddForms(true)}>
                Grup ekle
              </Button>
            )
          }
        />
      )}
    </div>
  );
}
