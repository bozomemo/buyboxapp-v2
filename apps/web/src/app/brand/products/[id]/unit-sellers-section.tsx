'use client';

/**
 * _Satıcılar (birim başına)_ — every seller of this product across all its linked cards, per unit
 * (doc 17 §2.2, build plan 11.4): "kimler bu ürünü kaç stokla satıyor".
 *
 * Everything that decides something is done server-side in `buildUnitSellerView`: the verdict
 * (the alarm's own `evaluateBand`), the order (exact, by cross-multiplying), and the stock in
 * units. This component only formats. The unit price is **display only** and says so: it is
 * rounded, and two offers that show the same unit price can sit on different sides of a bound.
 */

import { NativeTable } from '@/components/native-table/native-table';
import { STICKY_HEAD, TableFrame } from '@/components/table';
import { EmptyState, Section } from '@/components/ui';
import { formatMoney, formatNumber } from '@/lib/format';
import { labelOf, MARKETPLACE_LABELS } from '@/lib/labels';

type BandStatus = 'inBand' | 'belowMin' | 'aboveMax' | 'unknown';

export interface UnitSellerRowView {
  trackedProductId: string;
  marketplaceCode: string;
  unitMultiplier: number;
  sellerKey: string;
  sellerName: string | null;
  isBuybox: boolean;
  cardPrice: string;
  priceSource: 'finalPrice' | 'price';
  unitPrice: string;
  units: number | null;
  status: BandStatus;
  basis: 'shelf' | 'coupon' | null;
}

export interface UnitSellerSummaryView {
  sellerKey: string;
  marketplaceCode: string;
  sellerName: string | null;
  offerCount: number;
  /** `null` when no offer of this seller showed a stock (Trendyol publishes none). */
  units: number | null;
  unitsPartial: boolean;
  holdsBuybox: boolean;
  belowMin: boolean;
  aboveMax: boolean;
}

export interface UnitSellerViewData {
  rows: UnitSellerRowView[];
  sellers: UnitSellerSummaryView[];
  unreadCardIds: string[];
}

const STATUS_LABELS: Record<BandStatus, string> = {
  inBand: 'Aralıkta',
  belowMin: 'Min altında',
  aboveMax: 'Max üstünde',
  unknown: 'Bilinmiyor',
};

/** Same as İlanlar: only a breach earns colour. */
const STATUS_CLASS: Record<BandStatus, string> = {
  inBand: 'text-(--color-muted)',
  belowMin: 'text-(--color-danger) font-medium',
  aboveMax: 'text-(--color-warning) font-medium',
  unknown: 'text-(--color-muted)',
};

function sellerLabel(name: string | null): string {
  return name === null || name === '' ? 'Adı okunamayan satıcı' : name;
}

export function UnitSellersSection({
  view,
  cardLabels,
}: {
  view: UnitSellerViewData | undefined;
  /** Card label by tracked product id, for the _Kart_ column and the unread-card note. */
  cardLabels: ReadonlyMap<string, string>;
}) {
  // An older server sends no seller view; say nothing rather than "nobody sells it".
  if (view === undefined) return null;

  const totalUnits = view.sellers.reduce((sum, s) => sum + (s.units ?? 0), 0);
  const anyPartial = view.sellers.some((s) => s.unitsPartial);
  const anyKnown = view.sellers.some((s) => s.units !== null);
  const unread = view.unreadCardIds.map((id) => cardLabels.get(id) ?? id);

  return (
    <Section id="sellers" title="Satıcılar (birim başına)">
      {unread.length > 0 && (
        <p className="mb-2 text-xs text-(--color-warning)">
          Son bakışı okunamayan veya hiç bakılmamış kart: {unread.join(', ')}. Bu kartların satıcıları
          aşağıda yok.
        </p>
      )}
      {view.rows.length === 0 ? (
        <EmptyState
          message="Bağlı kartlarda satıcı görünmüyor."
          reason={
            unread.length > 0
              ? 'Bazı kartların son bakışı okunamadı; satıcı olmadığı anlamına gelmez.'
              : 'Bağlı kartların son bakışında kimse satmıyordu.'
          }
        />
      ) : (
        <>
          <p className="mb-2 text-sm">
            {formatNumber(view.sellers.length)} satıcı ·{' '}
            {anyKnown
              ? `toplam ${anyPartial ? 'en az ' : ''}${formatNumber(totalUnits)} birim stok`
              : 'stok bilgisi yok'}
          </p>
          <TableFrame maxHeight="none">
            <NativeTable gridId="unit-sellers-section-1">
              <thead className={STICKY_HEAD}>
                <tr className="text-left">
                  <th className="p-2">Satıcı</th>
                  <th className="p-2">Pazaryeri</th>
                  <th className="p-2">Kart</th>
                  <th className="p-2">Kart fiyatı</th>
                  <th className="p-2" title="Kart fiyatı ÷ çarpan, kuruşa yuvarlanmış — yalnızca gösterim için">
                    Birim fiyat*
                  </th>
                  <th className="p-2">Birim stok</th>
                  <th className="p-2">Aralık</th>
                </tr>
              </thead>
              <tbody>
                {view.rows.map((row) => (
                  <tr key={`${row.trackedProductId}:${row.sellerKey}`} className="border-t border-(--color-border)">
                    <td className="p-2">
                      {sellerLabel(row.sellerName)}
                      {row.isBuybox && <span className="ml-2 text-xs text-(--color-muted)">buybox</span>}
                    </td>
                    <td className="p-2">{labelOf(MARKETPLACE_LABELS, row.marketplaceCode)}</td>
                    <td className="p-2 text-xs">
                      {cardLabels.get(row.trackedProductId) ?? row.trackedProductId} · ×{row.unitMultiplier}
                    </td>
                    <td className="p-2 tabular-nums">
                      {formatMoney(BigInt(row.cardPrice))}
                      {row.priceSource === 'finalPrice' && (
                        <span className="ml-1 text-xs text-(--color-muted)">kuponlu</span>
                      )}
                    </td>
                    <td className="p-2 tabular-nums">{formatMoney(BigInt(row.unitPrice))}</td>
                    <td className="p-2 tabular-nums">{row.units === null ? '—' : formatNumber(row.units)}</td>
                    <td className={`p-2 ${STATUS_CLASS[row.status]}`}>
                      {STATUS_LABELS[row.status]}
                      {row.basis === 'coupon' && <span className="ml-1 text-xs">(kupon)</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </NativeTable>
          </TableFrame>
          <p className="mt-2 text-xs text-(--color-muted)">
            * Birim fiyat yuvarlanmış gösterimdir; aralık kararı kart fiyatıyla, sınırlar çarpanla çarpılarak
            verilir. Yalnızca buybox sahibi alarm açar; diğer satırlar bilgi içindir.
          </p>
          {view.sellers.length > 1 && (
            <TableFrame maxHeight="none">
              <NativeTable gridId="unit-sellers-section-2">
                <thead className={STICKY_HEAD}>
                  <tr className="text-left">
                    <th className="p-2">Satıcı</th>
                    <th className="p-2">Pazaryeri</th>
                    <th className="p-2">Kart sayısı</th>
                    <th className="p-2">Toplam birim stok</th>
                    <th className="p-2">Durum</th>
                  </tr>
                </thead>
                <tbody>
                  {view.sellers.map((s) => (
                    <tr key={s.sellerKey} className="border-t border-(--color-border)">
                      <td className="p-2">{sellerLabel(s.sellerName)}</td>
                      <td className="p-2">{labelOf(MARKETPLACE_LABELS, s.marketplaceCode)}</td>
                      <td className="p-2 tabular-nums">{formatNumber(s.offerCount)}</td>
                      <td className="p-2 tabular-nums">
                        {s.units === null ? '—' : `${s.unitsPartial ? 'en az ' : ''}${formatNumber(s.units)}`}
                      </td>
                      <td className="p-2 text-xs">
                        {[
                          s.holdsBuybox ? 'buybox' : null,
                          s.belowMin ? 'min altında' : null,
                          s.aboveMax ? 'max üstünde' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </NativeTable>
            </TableFrame>
          )}
        </>
      )}
    </Section>
  );
}
