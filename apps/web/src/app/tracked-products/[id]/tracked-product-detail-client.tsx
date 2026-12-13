'use client';
import { NativeTable } from '@/components/native-table/native-table';

import { Help } from '@/components/field-help';
import { DateFilter } from '@/components/brand-date/date-filter';
import { useSearchParams } from 'next/navigation';
import { isRange, recentMonth } from '@/components/brand-date/dates';
import { formatPercent } from '@/lib/format';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { PriceChart } from './end-label-chart';
import { STICKY_HEAD, TableFrame } from '@/components/table';
import { Download } from '@/components/icon';
import { Ago, Button, buttonClass, Chip, EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/ui';
import { downloadCsv } from '@/lib/csv';
import { formatDateTime, formatDecimal, formatMoney, formatNumber, kurusToDecimal } from '@/lib/format';
import { labelOf, MARKETPLACE_LABELS, STATUS_LABELS } from '@/lib/labels';
import { lookAnnotations } from '@/lib/price-chart-series';
import { marketplaceProductUrl } from '@/lib/product-url';

type BuyboxHolder = { key: string; name: string; count: number };
const shareColors = ['#4472c4','#ed7d31','#87939f','#e6ad19','#5599c9','#70a453','#345785','#a75627','#775ca3','#3b9393'];

function useInitialChartRange() {
  const params = useSearchParams();
  return useState(() => {
    const from = params.get('from') ?? '';
    const to = params.get('to') ?? '';
    return isRange(from,to) ? {from,to} : recentMonth();
  });
}

function BuyboxShare({ id }: { id: string }) {
  const [range, setRange] = useInitialChartRange();
  const [attempt, setAttempt] = useState(0);
  const url = '/api/tracked-products/' + encodeURIComponent(id) + '?' + new URLSearchParams({ view: 'buybox-share', ...range });
  const [result, setResult] = useState<{ url: string; holders?: BuyboxHolder[]; failed?: boolean } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    async function read() {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) setResult({ url, holders: data.holders });
      } catch {
        if (!controller.signal.aborted) setResult({ url, failed: true });
      }
    }
    void read();
    return () => controller.abort();
  }, [url, attempt]);

  const rows = result?.url === url ? result.holders : undefined;
  const total = rows?.reduce((sum, row) => sum + row.count, 0) ?? 0;
  let offset = 0;
  const slices = rows?.map((row, i) => {
    const start = offset;
    offset += row.count;
    const color = shareColors[i] ?? `hsl(${(i * 137.5) % 360} 52% 48%)`;
    return { ...row, color, stop: `${color} ${start / total * 100}% ${offset / total * 100}%` };
  });
  return <section aria-label="Buybox’ta bulunma oranı" className="min-w-0 border-t border-(--color-border) pt-4 xl:border-t-0 xl:border-l xl:pl-5 xl:pt-0">
    <h3 className="mb-2 text-[15px] font-semibold">Buybox’ta bulunma oranı<Help label="Buybox’ta bulunma oranı" text="Her mağazanın seçilen dönemde öne çıktığı kayıtların payı. Satıcısı belirlenemeyen kayıtlar hesaba katılmaz." /></h3>
    <div className="mb-3 xl:[&_[role=dialog]]:right-0 xl:[&_[role=dialog]]:left-auto"><DateFilter range={range} onChange={setRange} /></div>
    {result?.url === url && result.failed ? <p role="alert">Grafik yüklenemedi. <Button type="button" variant="ghost" size="sm" onClick={() => setAttempt(n => n + 1)}>Tekrar dene</Button></p>
      : !slices ? <p role="status">Grafik yükleniyor…</p>
      : !total ? <p className="text-sm text-(--color-muted)">Bu dönemde buybox satıcısı belirlenen kayıt yok.</p>
      : <>
        <div className="flex items-center gap-4">
          <div aria-hidden="true" className="aspect-square w-1/3 max-w-36 shrink-0 rounded-full" style={{background: 'conic-gradient(' + slices.map(s => s.stop).join(',') + ')'}} />
          <ul aria-label="Satıcı payları" className="max-h-40 min-w-0 flex-1 space-y-1 overflow-y-auto text-xs">
            {slices.map(s => <li key={s.key} className="flex items-baseline gap-2" title={s.count + ' / ' + total + ' kayıt'}>
              <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{background:s.color}} />
              <span className="min-w-0 flex-1 break-words">{s.name}</span><b>{formatPercent(100 * s.count / total)}</b>
            </li>)}
          </ul>
        </div>
        <p className="mt-2 text-xs text-(--color-muted)">{formatNumber(total)} kayıt</p>
      </>}
  </section>;
}


interface SellerPoint {
  observedAt: number;
  rank: number | null;
  price: string | null;
  finalPrice: string | null;
  offeredStock: number | null;
  stockFromHepsiburada?: boolean;
  /** `null` is unknown — an older row, or a look that failed. Never rendered as "no promotion". */
  sellerRating: number | null;
  dispatchTime: number | null;
  hasPromotion: boolean | null;
  promotionText: string | null;
}

interface Seller {
  key: string;
  sellerName: string;
  sellerRef: string | null;
  unverifiedKey: boolean;
  current: SellerPoint | null;
  previousPrice: string | null;
  firstSeenAt: number | null;
  lastSeenAt: number | null;
  points: SellerPoint[];
}

interface Detail {
  product: {
    id: string;
    marketplaceCode: string;
    productRef: string;
    unitPsf: string | null;
    productUrl: string;
    label: string;
    isActive: boolean;
    addedAt: number;
    lastScrapedAt: number | null;
  };
  window: { sinceMs: number; untilMs: number };
  latestLook: { observedAt: number; status: string; offers: number } | null;
  looks: { observedAt: number; status: string; offers: number; buyboxPrice: string | null }[];
  sellers: Seller[];
}

/**
 * Buybox price across the window — the same chart component the listing detail draws, so the two
 * screens read alike. Hovering a look names the seller who held the buybox then, which is the
 * question this screen exists to answer and the one a bare line cannot.
 *
 * The seller comes from `sellers[].points`, joined on `observedAt`: both series are built from
 * the same look rows (`summariseLooks` / `seriesBySeller`), so the timestamps are equal, not
 * merely close. A failed look contributes no price — a gap, never a zero.
 */
function PeriodPriceChart({id}:{id:string}){
  const [range,setRange]=useInitialChartRange();
  const [result,setResult]=useState<{url:string;data?:Detail;failed?:boolean}>();
  const url='/api/tracked-products/'+encodeURIComponent(id)+'?'+new URLSearchParams({view:'price-history',...range});
  useEffect(()=>{
    const ac=new AbortController();
    fetch(url,{signal:ac.signal}).then(async r=>{if(!r.ok)throw Error();const data=await r.json();if(!ac.signal.aborted)setResult({url,data});})
      .catch(()=>{if(!ac.signal.aborted)setResult({url,failed:true});});
    return ()=>ac.abort();
  },[url]);
  const current=result?.url===url?result:undefined;
  return <><DateFilter range={range} onChange={setRange}/>
    {!current?<p role="status">Grafik yükleniyor…</p>:current.failed?<p role="alert">Fiyat geçmişi yüklenemedi.</p>:
    current.data?.looks.length?<BuyboxChart looks={current.data.looks} sellers={current.data.sellers}/>:<p>Bu dönemde fiyat kaydı yok.</p>}</>;
}

function BuyboxChart({ looks, sellers }: { looks: Detail['looks']; sellers: Seller[] }) {
  const { buyboxSeller, secondPrice } = lookAnnotations(sellers);

  return (
    <PriceChart
      timestamps={looks.map((l) => l.observedAt)}
      series={[
        {
          key: 'buybox',
          label: 'Buybox',
          color: 'var(--color-warning)',
          values: looks.map((l) => (l.buyboxPrice ? BigInt(l.buyboxPrice) : null)),
        },
        {
          key: 'second',
          label: '2. Fiyat',
          color: 'var(--color-muted)',
          values: looks.map((l) => secondPrice.get(l.observedAt) ?? null),
        },
      ]}
      annotations={[
        { label: 'Buybox satıcı', values: looks.map((l) => buyboxSeller.get(l.observedAt) ?? null) },
        {
          label: 'Satıcı sayısı',
          values: looks.map((l) => (l.status === 'ok' ? formatNumber(l.offers) : null)),
        },
        {
          label: 'Bakış',
          values: looks.map((l) => STATUS_LABELS[l.status] ?? l.status),
        },
      ]}
    />
  );
}

/**
 * The promotion cell, and the reason it is a function rather than an inline ternary: it has
 * **three** outcomes, not two. `true` shows the promotion's own name when the page carried one;
 * `false` is a page that was read and had none; `null` — an older row, or a failed look — is
 * unknown, and rendering it as "yok" would tell an auditor a seller ran no campaign on a look
 * that never recorded whether they did.
 */
function promotionCell(point: SellerPoint | null): string {
  if (!point || point.hasPromotion === null) return '—';
  if (!point.hasPromotion) return 'yok';
  return point.promotionText ?? 'var';
}

/** Which way this seller's price moved since the look before — `null` when there is no earlier one. */
function priceDelta(seller: Seller): { kurus: bigint; up: boolean } | null {
  if (!seller.current?.price || !seller.previousPrice) return null;
  const now = BigInt(seller.current.price);
  const before = BigInt(seller.previousPrice);
  if (now === before) return null;
  return { kurus: now > before ? now - before : before - now, up: now > before };
}

/**
 * Takip edilen bir ürünün bütün satıcıları — fiyatları ve stokları (doc 06 §12.2, customer
 * feedback 2026-08-25). `/listings/[id]`'nin aksine burada maliyet şelalesi, motor durumu veya
 * fiyat gönderimi yok: bu ürünü biz satmıyoruz, `tracked_products` tablosu `Reprice`'ın hiç
 * görmediği bir tablo. Ekran tamamen **raporlamadır**.
 */
export function TrackedProductDetailClient({ id }: { id: string }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  // `useCallback` so the retry button in `ErrorState` and the effect below share one function
  // identity — the same shape `listing-detail-client.tsx` uses.
  const load = useCallback(() => {
    setError(null);
    fetch(`/api/tracked-products/${id}`)
      .then(async (r) => {
        const d = (await r.json()) as Detail & { error?: string };
        if (!r.ok) {
          setError(d.error ?? 'Ürün yüklenemedi.');
          return;
        }
        setDetail(d);
      })
      .catch(() => setError('Ürün yüklenemedi.'));
  }, [id]);

  useEffect(load, [load]);

  // Loading and error never share a line (doc 15 §3.2), and error carries a retry (§2 rule 6:
  // reuse the shared kit rather than a bare `<p>`).
  if (error) {
    return (
      <div className="p-6">
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="p-6">
        <LoadingState message="Ürün yükleniyor…" skeletonRows={3} />
      </div>
    );
  }

  const { product, latestLook, looks, sellers } = detail;

  // Sıralama sunucuda (`seriesBySeller`): önce şu an teklif veren satıcılar sıraya göre, sonra
  // sayfadan çekilmiş olanlar. Çekilen satıcının satırı silinmiyor — düşmüş olması da bilgidir.
  const ordered = sellers;
  const buybox = ordered.find((s) => s.current?.rank === 1);
  const cheapest = [...ordered]
    .filter((s) => s.current?.price)
    .sort((a, b) => (BigInt(a.current!.price!) < BigInt(b.current!.price!) ? -1 : 1))[0];
  const activeSellers = ordered.filter((s) => s.current !== null);
  // Review 2026-11-25 Y8: a seller that states no stock is unknown, not 0 — summed as 0, a
  // product nobody states stock for read as an empty shelf.
  const stockKnown = activeSellers.filter((s) => s.current?.offeredStock != null);
  const hbStocks = stockKnown.filter((s) => s.current?.stockFromHepsiburada).length;
  const totalStock = stockKnown.reduce((sum, s) => sum + (s.current?.offeredStock ?? 0), 0);
  const totalStockText =
    stockKnown.length === 0
      ? 'bilinmiyor'
      : stockKnown.length < activeSellers.length
        ? `en az ${formatNumber(totalStock)}`
        : formatNumber(totalStock);
  // Stored links are absolute when pasted and path-only when swept — see marketplaceProductUrl.
  const pageUrl = marketplaceProductUrl(product.marketplaceCode, product.productUrl);

  return (
    <div className="space-y-6">
      <PageHeader
        title={product.label}
        breadcrumb={[
          { label: 'Marka Denetimi' },
          { label: 'Takip Edilen Ürünler', href: '/tracked-products' },
          { label: product.label },
        ]}
        description={
          <>
              {labelOf(MARKETPLACE_LABELS, product.marketplaceCode)} · {product.productRef}
              {pageUrl && (
                <>
                  {' · '}
                  <a
                    href={pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-(--color-accent) hover:underline"
                  >
                    Ürün sayfasını aç
                  </a>
                </>
              )}
              {!product.isActive && (
                <span className="ml-2">
                  <Chip tone="neutral">Takip duraklatıldı</Chip>
                </span>
              )}
          </>
        }
        action={
          <Link href="/tracked-products" className={buttonClass('secondary', 'sm')}>
            ← Takip edilen ürünlere dön
          </Link>
        }
      />

      {/* Şu An */}
      <section className="rounded-xl border border-(--color-border) bg-(--color-surface) p-5 shadow-(--shadow-card)" aria-labelledby="now-heading">
        <h2 id="now-heading" className="mb-3 text-[15px] font-semibold">
          Şu An
        </h2>
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(19rem,2fr)]">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {product.unitPsf != null && (
            <div>
              <div className="text-xs text-(--color-muted)">Stok ürünü · Birim PSF</div>
              <div className="text-lg">{formatMoney(BigInt(product.unitPsf))}</div>
            </div>
          )}
          <div>
            <div className="text-xs text-(--color-muted)">Buybox Satıcı</div>
            <div className="text-lg">{buybox?.sellerName || '—'}</div>
          </div>
          <div>
            <div className="text-xs text-(--color-muted)">Buybox Fiyat</div>
            <div className="text-lg">
              {formatMoney(buybox?.current?.price ? BigInt(buybox.current.price) : null)}
            </div>
          </div>
          <div>
            <div className="text-xs text-(--color-muted)">En Ucuz Teklif</div>
            <div className="text-lg">
              {formatMoney(cheapest?.current?.price ? BigInt(cheapest.current.price) : null)}
            </div>
          </div>
          <div>
            <div className="text-xs text-(--color-muted)">Satıcı Sayısı</div>
            <div className="text-lg">{formatNumber(activeSellers.length)}</div>
          </div>
          <div>
            <div className="text-xs text-(--color-muted)">Toplam Görünen Stok</div>
            <div
              className="text-lg"
              title={
                stockKnown.length < activeSellers.length
                  ? `${formatNumber(activeSellers.length - stockKnown.length)} satıcı stok göstermiyor`
                  : undefined
              }
            >
              {totalStockText}
            </div>
            {hbStocks > 0 && (
              <div className="text-xs text-(--color-muted)">
                {formatNumber(hbStocks)} satıcının stoku Hepsiburada’dan
              </div>
            )}
          </div>
          <div>
            {/* İki ayrı olgu, iki ayrı satır: ne zaman baktık, ve en son ne zaman bir şey
                değişti. Faz 4'ten beri bakış ancak teklif seti kıpırdadığında kaydediliyor,
                yani fiyatı bir haftadır sabit olan ürün "bir haftadır bakılmamış" gibi
                okunurdu — okunmasın diye ikisi ayrı gösteriliyor. */}
            <div className="text-xs text-(--color-muted)">Son kontrol<Help label="Son kontrol" text="Ürünün en son kontrol edildiği zaman. Teklifler değişmediyse son değişiklik daha eski olabilir." /></div>
            <div className="text-sm">
              <Ago at={product.lastScrapedAt} never="henüz taranmadı" />
              {latestLook && latestLook.status !== 'ok' && (
                <span className="ml-1 text-(--color-danger)">
                  ⚠ {STATUS_LABELS[latestLook.status] ?? latestLook.status}
                </span>
              )}
            </div>
            {latestLook && (
              <div className="text-xs text-(--color-muted)">
                son değişiklik: <Ago at={latestLook.observedAt} />
              </div>
            )}
          </div>
        </div>
        <BuyboxShare id={id} />
        </div>
      </section>

      {/* Satıcılar */}
      <section className="rounded-xl border border-(--color-border) bg-(--color-surface) p-5 shadow-(--shadow-card)" aria-labelledby="sellers-heading">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="sellers-heading" className="text-[15px] font-semibold">
            Satıcılar
          </h2>
          <Button
            variant="secondary"
            size="sm"
            icon={Download}
            type="button"
            disabled={ordered.length === 0}
            onClick={() =>
              downloadCsv(
                `takip-urun-saticilar-${product.productRef}.csv`,
                ordered.map((s) => ({
                  Sıra: s.current?.rank ?? '',
                  Satıcı: s.sellerName,
                  'Satıcı No': s.sellerRef ?? '',
                  Fiyat: s.current?.price ? kurusToDecimal(s.current.price) : '',
                  'Müşteri Fiyatı': kurusToDecimal(s.current?.finalPrice),
                  Kampanya:
                    s.current?.hasPromotion === null || !s.current
                      ? ''
                      : s.current.hasPromotion
                        ? (s.current.promotionText ?? 'var')
                        : 'yok',
                  Stok: s.current?.offeredStock ?? '',
                  'Stok kaynağı': s.current?.stockFromHepsiburada ? 'Hepsiburada' : s.current?.offeredStock != null ? labelOf(MARKETPLACE_LABELS, product.marketplaceCode) : '',
                  'Satıcı Puanı': s.current?.sellerRating ?? '',
                  'Termin (gün)': s.current?.dispatchTime ?? '',
                  Durum: s.current ? 'teklifte' : 'çekilmiş',
                  'İlk Görülme': s.firstSeenAt ? formatDateTime(s.firstSeenAt) : '',
                  'Son Görülme': s.lastSeenAt ? formatDateTime(s.lastSeenAt) : '',
                })),
              )
            }
          >
            Excel&apos;e Aktar
          </Button>
        </div>

        {ordered.length === 0 ? (
          <EmptyState
            message="Bu ürün için henüz satıcı gözlemi yok."
            reason="ScrapeCompetitors işi çalıştığında dolar (varsayılan kapalı — Ayarlar'dan açılmalı)."
          />
        ) : (
          <TableFrame maxHeight="none">
            <NativeTable gridId="tracked-product-detail-client-1" grouped>
              <thead className={`${STICKY_HEAD} text-left uppercase text-(--color-muted)`}>
                <tr>
                  <th className="px-2 py-1">Sıra</th>
                  <th className="px-2 py-1">Satıcı</th>
                  <th className="px-2 py-1">Fiyat</th>
                  <th className="px-2 py-1">Değişim<Help label="Değişim" text="Satıcının son fiyatı ile önceki fiyatı arasındaki fark." /></th>
                  <th className="px-2 py-1">Kampanya</th>
                  <th className="px-2 py-1">Stok</th>
                  <th className="px-2 py-1">Puan</th>
                  <th className="px-2 py-1">Termin<Help label="Termin" text="Satıcının ürünü kargoya vermek için belirttiği süre." /></th>
                  <th className="px-2 py-1">Son Görülme</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--color-border)">
                {ordered.map((s) => {
                  const delta = priceDelta(s);
                  const isOpen = expanded === s.key;
                  return [
                    <tr key={s.key} className={s.current ? undefined : 'row-muted'}>
                      <td className="px-2 py-1">{s.current?.rank ?? '—'}</td>
                      <td className="px-2 py-1">
                        {/* A real button, not a row `onClick` (doc 15 §3.7: never a div/tr with
                            onClick as the only way to trigger it). */}
                        {/* kit-exempt: data cell is the control — the seller's name expands its row */}
                        <button
                          type="button"
                          onClick={() => setExpanded(isOpen ? null : s.key)}
                          aria-expanded={isOpen}
                          className="text-left hover:underline"
                        >
                          {s.sellerName || '(isimsiz)'}
                        </button>
                        {!s.current && <span className="ml-1 text-(--color-muted)">· teklifte değil</span>}
                      </td>
                      <td className="px-2 py-1">
                        {formatMoney(s.current?.price ? BigInt(s.current.price) : null)}
                        {/* One column (review 2026-11-25 O10): Trendyol's price already includes the
                            promotion, so the customer price is shown only where it differs. */}
                        {s.current?.finalPrice != null &&
                          s.current.price != null &&
                          s.current.finalPrice !== s.current.price && (
                            <div className="text-(--color-muted)">
                              sepette {formatMoney(BigInt(s.current.finalPrice))}
                            </div>
                          )}
                      </td>
                      <td className="px-2 py-1">
                        {delta ? (
                          <span className={delta.up ? 'text-(--color-danger)' : 'text-(--color-success)'}>
                            {delta.up ? '▲' : '▼'} {formatMoney(delta.kurus)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-2 py-1" title={s.current?.promotionText ?? undefined}>
                        {promotionCell(s.current)}
                      </td>
                      <td className="px-2 py-1">
                        {s.current?.offeredStock === null || s.current === null
                          ? '—'
                          : formatNumber(s.current.offeredStock)}
                        {s.current?.stockFromHepsiburada && <small className="ml-1 text-(--color-muted)" title="Eşleşen Hepsiburada satıcısının aynı ürün için bildirdiği stok">HB</small>}
                      </td>
                      <td className="px-2 py-1">
                        {s.current?.sellerRating == null || s.current.sellerRating === 0
                          ? '—'
                          : formatDecimal(s.current.sellerRating)}
                      </td>
                      <td className="px-2 py-1">
                        {s.current?.dispatchTime === null || s.current === null
                          ? '—'
                          : `${formatNumber(s.current.dispatchTime)} gün`}
                      </td>
                      <td className="px-2 py-1">
                        <Ago at={s.lastSeenAt} />
                      </td>
                    </tr>,
                    isOpen && (
                      <tr key={`${s.key}-history`}>
                        <td colSpan={9} className="bg-(--color-hover) px-4 py-2">
                          <div className="mb-1 text-xs text-(--color-muted)">
                            {s.sellerName || '(isimsiz)'} · bu satıcının pencere içindeki bakışları
                            {s.unverifiedKey && ' · satıcı numarası okunamadı, satırlar isme göre gruplandı'}
                          </div>
                          {/* Bu iç tablo bir denetim kaydı — geçmişte hangi bakışta ne olduğu
                              (doc 15 §3.3: "Absolute time is correct only where the exact instant
                              is the point"), tıpkı `/listings/[id]`'nin Fiyat Geçmişi'nin mutlak
                              zaman kullanmaya devam etmesi gibi. */}
                          <NativeTable gridId="tracked-product-detail-client-2">
                            <thead><tr><th>Tarih</th><th>Sıra</th><th>Fiyat</th><th>Stok</th><th>Kampanya</th></tr></thead>
                            <tbody className="divide-y divide-(--color-border)">
                              {[...s.points].reverse().map((p) => (
                                <tr key={p.observedAt}>
                                  <td className="py-0.5 pr-4">{formatDateTime(p.observedAt)}</td>
                                  <td className="py-0.5 pr-4">Sıra {p.rank ?? '—'}</td>
                                  <td className="py-0.5 pr-4">
                                    {formatMoney(p.price ? BigInt(p.price) : null)}
                                  </td>
                                  <td className="py-0.5 pr-4">
                                    Stok {p.offeredStock === null ? '—' : formatNumber(p.offeredStock)}
                                  </td>
                                  <td className="py-0.5 pr-4">{promotionCell(p)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </NativeTable>
                        </td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </NativeTable>
          </TableFrame>
        )}
      </section>

      {/* Bakış geçmişi — bu iç tablo da bir denetim kaydı, mutlak zaman kalıyor (yukarıdaki not). */}
      <section className="rounded-xl border border-(--color-border) bg-(--color-surface) p-5 shadow-(--shadow-card)" aria-labelledby="history-heading">
        <h2 id="history-heading" className="mb-3 text-[15px] font-semibold">
          Buybox Fiyat Geçmişi<Help label="Buybox fiyat geçmişi" text="Grafik, seçilen dönemde sepete eklemede öne çıkan teklifleri gösterir. Okunamayan fiyatlar sıfır kabul edilmez." />
        </h2>
        <PeriodPriceChart id={id} />
        {looks.length === 0 ? (
          <div className="mt-3">
            <EmptyState
              message="Henüz tarama kaydı yok."
              reason="İlk ürün taramasından sonra kayıtlar burada görünecek."
            />
          </div>
        ) : (
          <TableFrame className="mt-3" maxHeight="none">
            <NativeTable gridId="tracked-product-detail-client-3">
              <thead className={`${STICKY_HEAD} text-left uppercase text-(--color-muted)`}>
                <tr>
                  <th className="px-2 py-1">Bakış</th>
                  <th className="px-2 py-1">Durum</th>
                  <th className="px-2 py-1">Satıcı Sayısı</th>
                  <th className="px-2 py-1">Buybox Fiyat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--color-border)">
                {[...looks].reverse().map((l) => (
                  <tr key={l.observedAt} className={l.status === 'ok' ? '' : 'row-danger'}>
                    <td className="px-2 py-1">{formatDateTime(l.observedAt)}</td>
                    <td className="px-2 py-1">{STATUS_LABELS[l.status] ?? l.status}</td>
                    <td className="px-2 py-1">{l.status === 'ok' ? formatNumber(l.offers) : '—'}</td>
                    <td className="px-2 py-1">{formatMoney(l.buyboxPrice ? BigInt(l.buyboxPrice) : null)}</td>
                  </tr>
                ))}
              </tbody>
            </NativeTable>
          </TableFrame>
        )}
      </section>
    </div>
  );
}
