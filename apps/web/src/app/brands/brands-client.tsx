'use client';
import { NativeTable } from '@/components/native-table/native-table';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Pagination, STICKY_HEAD, TableFrame, usePagedRows } from '@/components/table';
import { Download, Search } from '@/components/icon';
import { Button, EmptyState, ErrorState, LoadingState, PageHeader, TextInput } from '@/components/ui';
import { downloadCsv } from '@/lib/csv';
import { formatNumber } from '@/lib/format';
import { foldSearch } from '@/lib/search';
import { labelOf, MARKETPLACE_LABELS } from '@/lib/labels';

interface Brand {
  id: string;
  marketplaceCode: string;
  name: string;
  listingCount: number;
}

/**
 * Marka bazlı gezinme (doc 06 §12.1, customer feedback 2026-08-25): "markaya basınca o markaya
 * ait ürünler görünmeli". Clicking a row filters `/listings` to that brand — the identical
 * cross-navigation `/stock` already does for a base stock code (doc 06 §4.5).
 *
 * Consistency pass (doc 15 §6, Phase 5): shared kit, six states, translated marketplace label.
 *
 * No `useColumnPrefs` (sweep report §2.4, considered deliberately, not an oversight): the grid is
 * three columns — Marka, Pazaryeri, Ürün — and every one of them is the reason a row exists to
 * click through in the first place. There is nothing to hide that would leave a usable row.
 */
export function BrandsClient() {
  const [brands, setBrands] = useState<Brand[]>([]);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const needle = foldSearch(text);
  const filtered = needle ? brands.filter((b) => foldSearch(b.name).includes(needle)) : brands;
  const paged = usePagedRows(filtered, { resetKey: needle });

  const load = useCallback(() => {
    setLoadError(null);
    fetch('/api/brands')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`Markalar yüklenemedi (HTTP ${r.status}).`))))
      .then((d: { brands: Brand[] }) => setBrands(d.brands))
      .catch((e: unknown) => setLoadError(e instanceof Error ? e.message : String(e)))
      .finally(() => setHasLoadedOnce(true));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!hasLoadedOnce) {
    return <LoadingState message="Markalar yükleniyor…" skeletonRows={4} />;
  }

  if (loadError) {
    return <ErrorState message={loadError} onRetry={load} />;
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Markalar"
        breadcrumb={[{ label: 'Satış' }, { label: 'Markalar' }]}
        description="Bugün yalnızca Trendyol için doldurulur — Hepsiburada'nın listeleme servisi marka bilgisi vermiyor."
        action={
          <Button
            variant="secondary"
            size="sm"
            icon={Download}
            type="button"
            disabled={brands.length === 0}
            onClick={() =>
              downloadCsv(
                'markalar.csv',
                brands.map((b) => ({
                  Marka: b.name,
                  Pazaryeri: labelOf(MARKETPLACE_LABELS, b.marketplaceCode),
                  Ürün: b.listingCount,
                })),
              )
            }
          >
            Excel&apos;e Aktar
          </Button>
        }
      />

      <TextInput
        icon={Search}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Marka ara…"
        aria-label="Marka ara"
        className="w-64"
      />

      {brands.length === 0 ? (
        <EmptyState
          message="Henüz marka bilgisi yok."
          reason="Trendyol ilanları içe aktarıldıktan sonra burası dolar."
        />
      ) : (
        <>
          <TableFrame>
            <NativeTable gridId="brands-client-table-1" className="w-full text-sm" pagination={paged}>
              <thead
                className={`${STICKY_HEAD} bg-(--color-hover) text-left text-xs uppercase text-(--color-muted)`}
              >
                <tr>
                  <th className="px-2 py-2">Marka</th>
                  <th className="px-2 py-2">Pazaryeri</th>
                  <th className="px-2 py-2 text-right">Ürün</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--color-border)">
                {paged.allRows.map((b) => (
                  <tr key={b.id}>
                    <td className="px-2 py-1">
                      <Link
                        href={`/listings?brandId=${encodeURIComponent(b.id)}&brandName=${encodeURIComponent(b.name)}`}
                        className="text-(--color-accent) hover:underline"
                      >
                        {b.name}
                      </Link>
                    </td>
                    <td className="px-2 py-1">{labelOf(MARKETPLACE_LABELS, b.marketplaceCode)}</td>
                    <td className="px-2 py-1 text-right">{formatNumber(b.listingCount)}</td>
                  </tr>
                ))}
                {paged.allRows.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-2 py-6 text-center text-(--color-muted)">
                      Aramayla eşleşen marka yok.
                    </td>
                  </tr>
                )}
              </tbody>
            </NativeTable>
          </TableFrame>

          <Pagination state={paged} label="marka" />
        </>
      )}
    </div>
  );
}
