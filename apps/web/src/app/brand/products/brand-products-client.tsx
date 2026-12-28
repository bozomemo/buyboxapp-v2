'use client';

/**
 * Ürünler — the brand manager's own products (doc 17 §2, doc 06 §12.5).
 *
 * The screen is a list of *products*, not of marketplace cards: one product lives on Trendyol and
 * Hepsiburada at once, and the whole point of the model is that its PSF is stated once, per unit,
 * and every card is compared against it after scaling (doc 17 §2.2). So the grid's own columns
 * are per unit, and the card count is what says whether a product is wired up to anything yet.
 *
 * Amounts are typed as text and parsed on the server by the exact parser — never `parseFloat`,
 * and never a float anywhere: money is bigint kuruş (CLAUDE.md).
 */

import { Help } from '@/components/field-help';
import { NativeTable } from '@/components/native-table/native-table';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { barcodeHint } from '@/lib/barcode-hint';
import {
  Button,
  buttonClass,
  ConfirmButton,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  PageHeader,
  Section,
  StatusBanner,
  TextInput,
} from '@/components/ui';
import { errorMessage } from '@/components/auth-card';
import { DEFAULT_PAGE_SIZE, Pagination, STICKY_HEAD, TableFrame } from '@/components/table';
import { formatDesi } from '@/lib/desi';
import { formatDateTime, formatMoney, formatNumber } from '@/lib/format';
import { ImportPanel } from './import-panel';
import { PermissionFieldset } from '@/lib/permissions';
import { labelOf, MARKETPLACE_LABELS } from '@/lib/labels';

interface BrandProduct {
  id: string;
  name: string;
  /** Kuruş as strings, per unit. */
  referencePrice: string;
  minPrice: string | null;
  maxPrice: string | null;
  upperBound: string;
  /** The upper bound is PSF standing in for an unset max — the column says so rather than lying. */
  upperBoundIsReferencePrice: boolean;
  barcode: string | null;
  /** Price to resellers, per unit, kuruş (doc 17 §8). Feeds the profit estimate only. */
  unitPrice: string | null;
  desi: number | null;
  source: string;
  referencePriceSource: string | null;
  cardCount: number;
  tolerance?:number|null;
  marketplaceCodes: string[];
  updatedAt: number;
}

interface FormState {
  id: string | null;
  name: string;
  referencePrice: string;
  minPrice: string;
  maxPrice: string;
  barcode: string;
  unitPrice: string;
  desi: string;
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  referencePrice: '',
  minPrice: '',
  maxPrice: '',
  barcode: '',
  unitPrice: '',
  desi: '',
};

const SOURCE_LABEL: Record<string, string> = {
  manual: 'El ile',
  excel: 'Excel',
  migration: 'Taşınan',
};

/** Major units for an input, from kuruş — the inverse of what the server parses back. */
function toInput(kurus: string | null): string {
  if (kurus === null) return '';
  const value = BigInt(kurus);
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  return `${negative ? '-' : ''}${magnitude / 100n},${(magnitude % 100n).toString().padStart(2, '0')}`;
}

export function BrandProductsClient() {
  const [rows, setRows] = useState<BrandProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [unlinkedOnly, setUnlinkedOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  // Review 2026-11-25 O6: a save error belongs beside the form, which sits below the fold.
  const [formError, setFormError] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string | null>(null);
  const barcodeKind = form.barcode.trim() === '' ? null : barcodeHint(form.barcode);

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams({
      limit: String(pageSize),
      offset: String(page * pageSize),
    });
    if (query.trim() !== '') params.set('text', query.trim());
    if (unlinkedOnly) params.set('unlinkedOnly', 'true');
    fetch(`/api/brand-products?${params.toString()}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: { products: BrandProduct[]; total: number }) => {
        setRows(d.products);
        setTotal(d.total);
        setLoadError(null);
      })
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [page, pageSize, query, unlinkedOnly]);

  useEffect(load, [load]);

  // `?edit=<id>` — "Düzenle" on the product's own page lands here with its form open
  // (review 2026-11-25). Read once on mount; the product is fetched, not looked up on this page.
  useEffect(() => {
    const editId = new URLSearchParams(window.location.search).get('edit');
    if (!editId) return;
    fetch(`/api/brand-products/${encodeURIComponent(editId)}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ product: BrandProduct }>) : null))
      .then((data) => {
        if (data?.product) edit(data.product);
      })
      .catch(() => undefined);
  }, []);

  function edit(row: BrandProduct) {
    setForm({
      id: row.id,
      name: row.name,
      referencePrice: toInput(row.referencePrice),
      minPrice: toInput(row.minPrice),
      maxPrice: toInput(row.maxPrice),
      barcode: row.barcode ?? '',
      unitPrice: toInput(row.unitPrice),
      desi: formatDesi(row.desi),
    });
    setFormOpen(true);
    setNotice(null);
    setFormError(null);
    setEditingName(row.name);
  }

  async function save() {
    setBusy(true);
    setNotice(null);
    setFormError(null);
    try {
      const body = {
        name: form.name,
        referencePrice: form.referencePrice,
        minPrice: form.minPrice,
        maxPrice: form.maxPrice,
        barcode: form.barcode,
        unitPrice: form.unitPrice,
        desi: form.desi,
      };
      const res = await fetch(form.id ? `/api/brand-products/${form.id}` : '/api/brand-products', {
        method: form.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; warnings?: string[] };
      if (!res.ok) {
        setFormError(data.error ?? 'Kaydedilemedi.');
        return;
      }
      // Warnings are the prices the manager may have meant differently — a PSF outside their own
      // band is coherent, so it is saved and said, never refused.
      setNotice({
        ok: true,
        message:
          data.warnings && data.warnings.length > 0
            ? `Kaydedildi. Dikkat: ${data.warnings.join(' ')}`
            : 'Kaydedildi.',
      });
      setForm(EMPTY_FORM);
      setFormOpen(false);
      setEditingName(null);
      load();
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    const res = await fetch(`/api/brand-products/${id}`, { method: 'DELETE' });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      setNotice({ ok: false, message: errorMessage(data, `Ürün silinemedi (HTTP ${res.status}).`) });
      return;
    }
    setNotice({ ok: true, message: 'Ürün silindi. Kartları takip listesinde kaldı.' });
    load();
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Ürünler"
        breadcrumb={[{ label: 'Marka Denetimi' }, { label: 'Ürünler' }]}
        help="Ürününüzü bir veya birden çok pazaryeri kartına bağlayarak fiyatlarını birlikte izleyebilirsiniz."
      />

      {notice && <StatusBanner ok={notice.ok} message={notice.message} />}

      <Section id="brand-products" title="Ürün listesi">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Field label="Ürün ara">
            <TextInput
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setQuery(text);
                  setPage(0);
                }
              }}
              placeholder="Ürün adı ya da barkod"
              className="w-64"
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
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={unlinkedOnly}
              onChange={(e) => {
                setUnlinkedOnly(e.target.checked);
                setPage(0);
              }}
            />
            Kartı olmayanlar
          </label>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <a href="#brand-import" className={buttonClass('secondary', 'sm')}>Excel'den yükle</a>
            <PermissionFieldset permission="catalogue.manage">
            {/* One way to close the form, its own Kapat (review 2026-11-25): this used to turn into a
                second cancel button while the form was open. */}
            <Button
              type="button"
              disabled={formOpen && form.id === null}
              onClick={() => {
                setForm(EMPTY_FORM);
                setFormOpen(true);
                setNotice(null);
                setFormError(null);
                setEditingName(null);
              }}
            >
              Yeni Ürün
            </Button>
            </PermissionFieldset>
          </div>
        </div>

        <PermissionFieldset permission="catalogue.manage">
        {formOpen && (
          <div
            role="group"
            aria-label={form.id && editingName ? `Düzenleniyor: ${editingName}` : 'Yeni ürün'}
            className="mb-4 rounded-xl border border-(--color-border) bg-(--color-bg) p-4"
          >
            <h3 className="mb-3 text-sm font-semibold">
              {form.id && editingName ? `Düzenleniyor: ${editingName}` : 'Yeni ürün'}
            </h3>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Ürün adı">
                <TextInput
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-72"
                />
              </Field>
              <Field label="PSF (birim)" help="Tavsiye edilen perakende satış fiyatı. Ürünün tek birimi için girilir.">
                <TextInput
                  value={form.referencePrice}
                  onChange={(e) => setForm({ ...form, referencePrice: e.target.value })}
                  placeholder="örn. 1.249,90"
                  className="w-32"
                />
              </Field>
              <Field label="Alt sınır" help="Birim fiyat bu değerin altına inince alarm oluşur. Boşsa alt sınır izlenmez.">
                <TextInput
                  value={form.minPrice}
                  onChange={(e) => setForm({ ...form, minPrice: e.target.value })}
                  placeholder="boş = alarm yok"
                  className="w-32"
                />
              </Field>
              <Field label="Üst sınır" help="Ayrı bir üst sınır girmezseniz sistem PSF değerini kullanır.">
                <TextInput
                  value={form.maxPrice}
                  onChange={(e) => setForm({ ...form, maxPrice: e.target.value })}
                  placeholder="boş = PSF"
                  className="w-32"
                />
              </Field>
              <Field
                label="Barkod"
                hint={
                  barcodeKind === 'other'
                    ? 'Barkod geçerli bir EAN/GTIN değil; pazaryeri kartlarıyla eşleşmez.'
                    : barcodeKind === 'scientific'
                      ? 'Barkod Excel’in bilimsel gösterimine dönmüş; rakamları kaybolmuş.'
                      : undefined
                }
              >
                <TextInput
                  value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                  placeholder="öneri için"
                  className="w-40"
                />
              </Field>
              <Field label="Birim fiyat (KDV dahil)" help="Ürünü satıcıya verdiğiniz KDV dahil birim fiyat. Tahmini kâr hesabında kullanılır.">
                <TextInput
                  value={form.unitPrice}
                  onChange={(e) => setForm({ ...form, unitPrice: e.target.value })}
                  placeholder="satıcıya satış"
                  className="w-32"
                />
              </Field>
              <Field label="Desi" help="Kargo maliyetini hesaplamak için kullanılan paket ölçüsü. Fiyat alarmını etkilemez.">
                <TextInput
                  value={form.desi}
                  onChange={(e) => setForm({ ...form, desi: e.target.value })}
                  placeholder="örn. 4,5"
                  className="w-20"
                />
              </Field>
              <Button type="button" disabled={busy} onClick={() => void save()}>
                {busy ? 'Kaydediliyor…' : form.id ? 'Güncelle' : 'Ekle'}
              </Button>
              <Button
                variant="secondary"
                type="button"
                onClick={() => {
                  setForm(EMPTY_FORM);
                  setFormOpen(false);
                  setFormError(null);
                  setEditingName(null);
                }}
              >
                Kapat
              </Button>
            </div>
            {formError && (
              <p role="alert" className="mt-2 text-sm text-(--color-danger)">
                {formError}
              </p>
            )}
          </div>
        )}
        </PermissionFieldset>

        {loadError ? (
          <ErrorState message={loadError} onRetry={load} />
        ) : loading ? (
          <LoadingState message="Ürünler yükleniyor…" skeletonRows={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            message={query.trim() === '' && !unlinkedOnly ? 'Henüz ürün yok.' : 'Bu filtreye uyan ürün yok.'}
            reason={
              query.trim() === '' && !unlinkedOnly
                ? 'Kendi ürünlerinizi ekleyin, sonra her ürüne pazaryeri kartlarını bağlayın.'
                : 'Aramayı ya da filtreyi değiştirin.'
            }
          />
        ) : (
          <>
            <TableFrame maxHeight="none">
              <NativeTable gridId="brand-products-client-1" external>
                <thead className={STICKY_HEAD}>
                  <tr className="text-left whitespace-nowrap">
                    <th className="min-w-56 p-2">Ürün</th>
                    <th className="p-2">PSF<Help label="PSF" text="Tavsiye edilen perakende satış fiyatı. Ürünün tek birimi için girilir." /></th>
                    <th className="p-2">PSF toleransı<Help label="PSF toleransı" text="Oranı değiştirmek için tıklayın. Genel değer Kâr Ayarları’ndan gelir." /></th>
                    <th className="p-2">Min</th>
                    <th className="p-2">Üst sınır<Help label="Üst sınır" text="Ayrı bir üst sınır girmezseniz sistem PSF değerini kullanır." /></th>
                    <th className="p-2">Barkod</th>
                    <th className="p-2">Birim fiyat<Help label="Birim fiyat" text="Ürünü satıcıya verdiğiniz KDV dahil birim fiyat. Tahmini kâr hesabında kullanılır." /></th>
                    <th className="p-2">Desi<Help label="Desi" text="Kargo maliyetini hesaplamak için kullanılan paket ölçüsü. Fiyat alarmını etkilemez." /></th>
                    <th className="p-2">Kart<Help label="Kart" text="Bu stok ürününe bağladığınız pazaryeri kartlarının sayısı." /></th>
                    <th className="p-2">Kaynak</th>
                    <th className="p-2">Güncellendi</th>
                    <th className="p-2" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-t border-(--color-border)">
                      <td className="p-2">
                        <Link className="underline" href={`/brand/products/${row.id}`}>
                          {row.name}
                        </Link>
                      </td>
                      <td className="p-2 tabular-nums">{formatMoney(BigInt(row.referencePrice))}</td>
                      <td className="p-2"><Link className="underline tabular-nums" href={'/brand/products/'+row.id+'#stock-psf-tolerance'}>{row.tolerance==null?'Genel':'%'+row.tolerance.toLocaleString('tr-TR')}</Link></td>
                      <td className="p-2 tabular-nums">
                        {row.minPrice === null ? (
                          <span className="text-(--color-muted)" title="Alt sınır alarmı yok">
                            —
                          </span>
                        ) : (
                          formatMoney(BigInt(row.minPrice))
                        )}
                      </td>
                      <td className="p-2 tabular-nums">
                        {formatMoney(BigInt(row.upperBound))}
                        {row.upperBoundIsReferencePrice && (
                          <span className="ml-1 text-xs text-(--color-muted)" title="Max girilmemiş">
                            PSF
                          </span>
                        )}
                      </td>
                      <td className="p-2">{row.barcode ?? '—'}</td>
                      <td className="p-2 tabular-nums">
                        {row.unitPrice === null ? '—' : formatMoney(BigInt(row.unitPrice))}
                      </td>
                      <td className="p-2 tabular-nums">{row.desi === null ? '—' : formatDesi(row.desi)}</td>
                      <td className="p-2">
                        {row.cardCount === 0 ? (
                          <span className="text-(--color-warning)" title="Bu ürün hiçbir karta bağlı değil">
                            yok
                          </span>
                        ) : (
                          <>
                            {formatNumber(row.cardCount)}
                            <span className="ml-1 text-xs text-(--color-muted)">
                              {row.marketplaceCodes.map((code) => labelOf(MARKETPLACE_LABELS, code)).join(', ')}
                            </span>
                          </>
                        )}
                      </td>
                      <td className="p-2 text-xs">{SOURCE_LABEL[row.source] ?? row.source}</td>
                      <td className="p-2 text-xs">{formatDateTime(row.updatedAt)}</td>
                      <td className="p-2">
                        <PermissionFieldset permission="catalogue.manage">
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button
                            variant="secondary"
                            type="button"
                            size="sm"
                            onClick={() => edit(row)}
                          >
                            Düzenle
                          </Button>
                          <ConfirmButton
                            requireConfirm
                            confirmTone="danger"
                            confirmMessage={`"${row.name}" silinsin mi? Kartları takip listesinde kalır.`}
                            className={buttonClass('secondary', 'sm')}
                            onConfirmed={() => void remove(row.id)}
                          >
                            Sil
                          </ConfirmButton>
                        </div>
                        </PermissionFieldset>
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
              label="ürün"
            />
          </>
        )}
      </Section>
      <ImportPanel onImported={load} />
    </div>
  );
}
