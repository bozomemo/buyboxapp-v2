'use client';

/**
 * One brand product: its cards, their multipliers, which card is primary, and the barcode
 * suggestions (doc 17 §2.4).
 *
 * Two rules from the spec are visible in the interaction rather than only enforced behind it:
 *
 * - **The multiplier is asked, never defaulted.** The add-card field starts empty and the form
 *   refuses to submit without it. A pre-filled 1 is a question nobody reads, and the multiplier
 *   is what every band comparison for that card is scaled by.
 * - **A suggestion is an offer, not a link.** _Bu kart sizin ürününüz olabilir_ fills the card in
 *   and still asks the multiplier; nothing is linked until the operator presses the button.
 */

import { Help } from '@/components/field-help';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { STICKY_HEAD, TableFrame } from '@/components/table';
import {
  Ago,
  Button,
  buttonClass,
  ConfirmButton,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  PageHeader,
  Section,
  StatCard,
  StatusBanner,
  TextInput,
} from '@/components/ui';
import { formatDesi } from '@/lib/desi';
import { formatMoney, formatNumber } from '@/lib/format';
import { labelOf, MARKETPLACE_LABELS } from '@/lib/labels';
import { marketplaceProductUrl } from '@/lib/product-url';
import { BandRealismNote, type BandRealismView } from './band-realism-note';
import { UnitSellersSection, type UnitSellerViewData } from './unit-sellers-section';
import {ToleranceEditor} from '@/components/tolerance-editor';
import { PermissionFieldset } from '@/lib/permissions';

interface Product {
  id: string;
  name: string;
  referencePrice: string;
  minPrice: string | null;
  maxPrice: string | null;
  upperBound: string;
  upperBoundIsReferencePrice: boolean;
  barcode: string | null;
  unitPrice: string | null;
  desi: number | null;
  source: string;
  referencePriceSource: string | null;
  updatedAt: number;
}

interface Card {
  id: string;
  trackedProductId: string;
  marketplaceCode: string;
  label: string;
  productRef: string;
  productUrl: string;
  unitMultiplier: number;
  isPrimary: boolean;
  linkSource: string;
  isActive: boolean;
  barcode: string | null;
  lastScrapedAt: number | null;
  hasSellers: boolean | null;
  /** The per-unit thresholds scaled to this card — computed server-side, never by dividing. */
  cardReferencePrice: string;
  cardMinPrice: string | null;
  cardUpperBound: string;
}

interface Suggestion {
  id: string;
  marketplaceCode: string;
  label: string;
  productRef: string;
  productUrl: string;
}

const LINK_SOURCE_LABEL: Record<string, string> = {
  manual: 'el ile',
  excel: 'Excel',
  barcodeSuggestion: 'barkod önerisi',
  migration: 'taşıma',
};

export function BrandProductDetailClient({ id }: { id: string }) {
  const [product, setProduct] = useState<Product | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [realism, setRealism] = useState<BandRealismView | undefined>(undefined);
  const [sellerView, setSellerView] = useState<UnitSellerViewData | undefined>(undefined);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // The add-card form. `link` and `trackedProductId` are the two ways in; a suggestion fills the
  // second. The multiplier is deliberately a string so "empty" stays distinguishable from 1.
  const [link, setLink] = useState('');
  const [pickedCard, setPickedCard] = useState<Suggestion | null>(null);
  const [multiplier, setMultiplier] = useState('');
  const [asPrimary, setAsPrimary] = useState(false);
  const [multiplierError, setMultiplierError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    fetch(`/api/brand-products/${id}`)
      .then(async (r) => {
        if (!r.ok) throw new Error(((await r.json()) as { error?: string }).error ?? 'Ürün okunamadı.');
        return r.json() as Promise<{
          product: Product;
          cards: Card[];
          suggestions: Suggestion[];
          realism?: BandRealismView;
          sellerView?: UnitSellerViewData;
        }>;
      })
      .then((d) => {
        setProduct(d.product);
        setCards(d.cards);
        setSuggestions(d.suggestions);
        setRealism(d.realism);
        setSellerView(d.sellerView);
        setLoadError(null);
      })
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(load, [load]);

  async function removeProduct() {
    const res = await fetch(`/api/brand-products/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setNotice({ ok: false, message: data.error ?? `Ürün silinemedi (HTTP ${res.status}).` });
      return;
    }
    window.location.assign('/brand/products');
  }

  async function addCard() {
    const count = Number(multiplier);
    if (!Number.isSafeInteger(count) || count < 1) {
      // Beside the field, not at the top of the page (review 2026-11-25 O6/O7): the form sits
      // below the fold, and a banner up there was never seen.
      setMultiplierError("Bu kartta kaç birim satılıyor? Tek ürünse 1, 3'lü paketse 3 yazın.");
      return;
    }
    setMultiplierError(null);
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/brand-products/${id}/cards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackedProductId: pickedCard?.id,
          link: pickedCard ? undefined : link,
          unitMultiplier: count,
          isPrimary: asPrimary,
          linkSource: pickedCard ? 'barcodeSuggestion' : 'manual',
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; demotedCardId?: string | null };
      if (!res.ok) {
        setNotice({ ok: false, message: data.error ?? 'Kart bağlanamadı.' });
        return;
      }
      setNotice({
        ok: true,
        message: data.demotedCardId
          ? 'Kart bağlandı ve bu pazaryerinin birincil kartı oldu; öncekisi bağlı kalmaya devam ediyor.'
          : 'Kart bağlandı.',
      });
      setLink('');
      setPickedCard(null);
      setMultiplier('');
      setAsPrimary(false);
      load();
    } finally {
      setBusy(false);
    }
  }

  async function patchCard(cardId: string, body: { unitMultiplier?: number; isPrimary?: boolean }) {
    const res = await fetch(`/api/brand-products/${id}/cards`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cardId, ...body }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    setNotice(
      res.ok
        ? { ok: true, message: 'Kart güncellendi.' }
        : { ok: false, message: data.error ?? 'Güncellenemedi.' },
    );
    load();
  }

  async function unlink(cardId: string) {
    await fetch(`/api/brand-products/${id}/cards?cardId=${encodeURIComponent(cardId)}`, { method: 'DELETE' });
    setNotice({ ok: true, message: 'Kart bağı kaldırıldı. Kart takip listesinde kalmaya devam ediyor.' });
    load();
  }

  if (loadError) return <ErrorState message={loadError} onRetry={load} />;
  if (loading || !product) return <LoadingState message="Ürün yükleniyor…" skeletonRows={4} />;

  return (
    <PermissionFieldset permission="catalogue.manage">
    <div className="space-y-4">
      <PageHeader
        title={product.name}
        breadcrumb={[{ label: 'Marka Denetimi' }, { label: 'Stok', href: '/brand/products' }, { label: product.name }]}
        description={product.barcode ? `Barkod ${product.barcode}` : undefined}
        action={
          <>
            <Link className={buttonClass('secondary', 'sm')} href="/brand/products">
              Stok listesine dön
            </Link>
            {/* The product itself, from its own page (review 2026-11-25). */}
            <PermissionFieldset permission="catalogue.manage">
              <Link className={buttonClass('secondary', 'sm')} href={`/brand/products?edit=${encodeURIComponent(id)}`}>
                Düzenle
              </Link>
              <ConfirmButton
                requireConfirm
                confirmTone="danger"
                confirmMessage={`${product.name} silinsin mi? Bağlı kartlar takip listesinde kalır; bu ürünün fiyat aralığı ve alarmları silinir.`}
                className={buttonClass('ghost-danger', 'sm')}
                onConfirmed={() => void removeProduct()}
              >
                Ürünü sil
              </ConfirmButton>
            </PermissionFieldset>
          </>
        }
      />

      {/* Detail pattern (spec 2026-11-03 §6.1, 3): the band this product is judged against, as
          numbers rather than a sentence. Money stays bigint until `formatMoney`. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Birim PSF" value={formatMoney(BigInt(product.referencePrice))} />
        <StatCard
          label="Min"
          value={product.minPrice === null ? '—' : formatMoney(BigInt(product.minPrice))}
          delta={product.minPrice === null ? 'Alt sınır alarmı yok' : undefined}
        />
        <StatCard
          label="Üst sınır"
          value={formatMoney(BigInt(product.upperBound))}
          delta={product.upperBoundIsReferencePrice ? 'Max girilmemiş, PSF geçerli' : undefined}
        />
        <StatCard label="Bağlı kart" value={formatNumber(cards.length)} />
        {/* doc 17 §8: what the reseller pays and the parcel size — the profit estimate's inputs. */}
        <StatCard
          label="Birim fiyat (satıcıya)"
          value={product.unitPrice === null ? '—' : formatMoney(BigInt(product.unitPrice))}
          delta={product.unitPrice === null ? 'Girilmemiş — kâr tahmini yapılamaz' : undefined}
        />
        <StatCard
          label="Desi"
          value={product.desi === null ? '—' : formatDesi(product.desi)}
          delta={product.desi === null ? 'Girilmemiş — kâr tahmini yapılamaz' : undefined}
        />
      </div>

      <ToleranceEditor key={id} id={id}/>
      <BandRealismNote realism={realism} />

      {notice && <StatusBanner ok={notice.ok} message={notice.message} />}

      <Section id="cards" title="Bağlı pazaryeri kartları" help="Bir stok ürününün farklı pazaryeri ilanlarını ve her ilanın paket adedine göre hesaplanan sınırlarını gösterir.">
        {cards.length === 0 ? (
          <EmptyState
            message="Bu ürüne bağlı kart yok."
            reason="Bir pazaryeri kartı bağlanana kadar bu ürün için ne fiyat izlenir ne de alarm üretilir."
          />
        ) : (
          <TableFrame>
            <table className="w-full text-sm">
              <thead className={STICKY_HEAD}>
                <tr className="text-left">
                  <th className="p-2">Pazaryeri</th>
                  <th className="p-2">Kart</th>
                  <th className="p-2">Çarpan<Help label="Çarpan" text="Bir paketteki ürün adedi. Örneğin üçlü paket için 3 girin. Kartın fiyat sınırları bu sayı ile çarpılır." /></th>
                  <th className="p-2">Kart PSF<Help label="Kart PSF" text="Birim PSF ile paketteki ürün adedinin çarpımı." /></th>
                  <th className="p-2">Kart alt/üst</th>
                  <th className="p-2">Birincil<Help label="Birincil" text="Excel yüklemesinde bu stok ürününü bulmak için kullanılan kart." /></th>
                  <th className="p-2">Bağ</th>
                  <th className="p-2">Son bakış</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {cards.map((card) => (
                  <tr key={card.id} className="border-t border-(--color-border)">
                    <td className="p-2">{labelOf(MARKETPLACE_LABELS, card.marketplaceCode)}</td>
                    <td className="p-2">
                      {marketplaceProductUrl(card.marketplaceCode, card.productUrl) === null ? (
                        card.label
                      ) : (
                        <a
                          className="underline"
                          href={marketplaceProductUrl(card.marketplaceCode, card.productUrl)!}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {card.label}
                        </a>
                      )}
                      <div className="text-xs text-(--color-muted)">
                        {card.productRef}
                        {!card.isActive && ' · pasif'}
                        {card.hasSellers === false && ' · satıcısız'}
                      </div>
                    </td>
                    <td className="p-2">
                      <MultiplierCell
                        value={card.unitMultiplier}
                        onChange={(next) => void patchCard(card.id, { unitMultiplier: next })}
                      />
                    </td>
                    {/* Card-level, so it is directly comparable with the card's own price — the
                        threshold is multiplied, the price is never divided (doc 17 §2.2). */}
                    <td className="p-2 tabular-nums">{formatMoney(BigInt(card.cardReferencePrice))}</td>
                    <td className="p-2 tabular-nums">
                      {card.cardMinPrice === null ? '—' : formatMoney(BigInt(card.cardMinPrice))}
                      {' / '}
                      {formatMoney(BigInt(card.cardUpperBound))}
                    </td>
                    <td className="p-2">
                      {card.isPrimary ? (
                        <span title="Excel içe aktarımında bu ürünü bulan kart">evet</span>
                      ) : (
                        <Button
                          variant="secondary"
                          type="button"
                          size="sm"
                          onClick={() => void patchCard(card.id, { isPrimary: true })}
                        >
                          Birincil yap
                        </Button>
                      )}
                    </td>
                    <td className="p-2 text-xs">{LINK_SOURCE_LABEL[card.linkSource] ?? card.linkSource}</td>
                    <td className="p-2 text-xs">
                      <Ago at={card.lastScrapedAt} never="hiç bakılmadı" />
                    </td>
                    <td className="p-2 text-right">
                      <ConfirmButton
                        requireConfirm
                        confirmTone="danger"
                        confirmMessage="Kart bağı kaldırılsın mı? Kart takip listesinde kalır."
                        className={buttonClass('secondary', 'sm')}
                        onConfirmed={() => void unlink(card.id)}
                      >
                        Bağı kaldır
                      </ConfirmButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableFrame>
        )}
      </Section>

      <UnitSellersSection
        view={sellerView}
        cardLabels={new Map(cards.map((card) => [card.trackedProductId, card.label]))}
      />

      <Section id="add-card" title="Kart ekle" card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Ürün linki" hint="Trendyol veya Hepsiburada ürün sayfası">
            <TextInput
              value={pickedCard ? `${labelOf(MARKETPLACE_LABELS, pickedCard.marketplaceCode)} · ${pickedCard.label}` : link}
              onChange={(e) => {
                setPickedCard(null);
                setLink(e.target.value);
              }}
              placeholder="https://www.trendyol.com/…-p-123456"
              className="w-96"
            />
          </Field>
          <Field label="Adet çarpanı" help="Bir paketteki ürün adedi. Örneğin üçlü paket için 3 girin. Kartın fiyat sınırları bu sayı ile çarpılır." error={multiplierError ?? undefined}>
            <TextInput
              value={multiplier}
              aria-invalid={multiplierError !== null}
              onChange={(e) => {
                setMultiplier(e.target.value);
                setMultiplierError(null);
              }}
              inputMode="numeric"
              placeholder="örn. 3"
              className="w-28"
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={asPrimary} onChange={(e) => setAsPrimary(e.target.checked)} />
            Bu pazaryerinde birincil kart olsun
          </label>
          <Button type="button" disabled={busy} onClick={() => void addCard()}>
            {busy ? 'Bağlanıyor…' : 'Bağla'}
          </Button>
        </div>
        {pickedCard && (
          <p className="mt-2 text-xs text-(--color-muted)">
            Öneriden seçildi: {pickedCard.productRef}.{' '}
            <Button variant="ghost" size="sm" type="button" onClick={() => setPickedCard(null)}>
              Vazgeç
            </Button>
          </p>
        )}
      </Section>

      <Section id="suggestions" title="Bu kart sizin ürününüz olabilir">
        {suggestions.length === 0 ? (
          <EmptyState
            message="Öneri yok."
            reason={
              product.barcode
                ? 'Bu barkodu taşıyan, henüz bir ürüne bağlanmamış kart bulunmadı.'
                : 'Öneriler barkodla bulunur; bu üründe barkod yazılı değil. Trendyol kartları barkod vermez, Hepsiburada verir.'
            }
          />
        ) : (
          <ul className="space-y-2 text-sm">
            {suggestions.map((suggestion) => (
              <li
                key={suggestion.id}
                className="flex flex-wrap items-center gap-3 rounded-lg border border-(--color-border) bg-(--color-surface) p-3"
              >
                <span className="text-xs text-(--color-muted)">{labelOf(MARKETPLACE_LABELS, suggestion.marketplaceCode)}</span>
                <a className="underline" href={suggestion.productUrl} target="_blank" rel="noreferrer">
                  {suggestion.label}
                </a>
                <Button
                  variant="secondary"
                  type="button"
                  size="sm" className="ml-auto"
                  onClick={() => {
                    // Fills the form and scrolls the multiplier into view: accepting a suggestion
                    // still has to answer "kaç adet?" before anything is written.
                    setPickedCard(suggestion);
                    setMultiplier('');
                    setNotice({ ok: true, message: 'Kart seçildi. Adet çarpanını yazıp Bağla deyin.' });
                  }}
                >
                  Bunu bağla
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
    </PermissionFieldset>
  );
}

/** An inline multiplier editor: it only writes when the value actually changed and is valid. */
function MultiplierCell({ value, onChange }: { value: number; onChange: (next: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <TextInput
      value={text}
      inputMode="numeric"
      aria-label="Adet çarpanı"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const next = Number(text);
        if (!Number.isSafeInteger(next) || next < 1) {
          setText(String(value));
          return;
        }
        if (next !== value) onChange(next);
      }}
      className="w-16 tabular-nums"
    />
  );
}
