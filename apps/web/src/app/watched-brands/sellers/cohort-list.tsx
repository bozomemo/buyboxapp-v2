import { PageHeader } from '@/components/ui';
import type { Scope } from '@/lib/server/overview';
import { MARKETPLACE_LABELS } from '@/lib/labels';
import Link from 'next/link';
import { bounds, type DateRange } from '@/components/brand-date/dates';
import { cohortLabels, sellerPeriod, type Cohort } from '@/lib/server/seller-period';
export async function CohortList({
  range,
  cohort,
  scope,
}: {
  range: DateRange;
  cohort: Cohort;
  scope: Scope;
}) {
  const firms = (await sellerPeriod(range, scope))[cohort],
    { sinceMs, untilMs } = bounds(range);
  const date = (s: string) => s.split('-').reverse().join('.');
  return (
    <section className="space-y-4">
      <Link
        href={
          '/?' +
          new URLSearchParams({
            ...range,
            brand: scope.brand ?? '',
            market: scope.market ?? '',
            ...(scope.linked ? { scope: 'linked' } : scope.all ? { scope: 'all' } : {}),
          })
        }
      >
        ← Panel
      </Link>
      <PageHeader
        title={`Marka Satıcıları · ${cohortLabels[cohort]}`}
        help="Yeni satıcılar yalnız dönem sonunda, eski satıcılar yalnız dönem başında aktif olanlardır. Dönem içindeki geçici değişiklikler bu iki gruba girmez."
      />
      <p>
        {scope.linked ? 'Sadece eşleşenler' : scope.all ? 'Tüm takip edilen ürünler' : 'İlanlarım'} ·{' '}
        {scope.brand && scope.brand + ' · '}
        {scope.market && (MARKETPLACE_LABELS[scope.market] ?? scope.market) + ' · '}
        {date(range.from)} – {date(range.to)}
        {firms && ' · ' + firms.length + ' firma'}
      </p>
      {firms === null ? (
        <p>Karşılaştırma için yeterli tarama kaydı yok.</p>
      ) : !firms.length ? (
        <p>Bu dönemde bu grupta satıcı yok.</p>
      ) : (
        <div className="divide-y divide-(--color-border) rounded-lg border border-(--color-border)">
          {firms.map((group) => (
            <div key={group[0]!.market + group[0]!.ref} className="flex flex-wrap gap-4 p-3">
              {group.map((s) => (
                <Link
                  className="text-(--color-link)"
                  key={s.market + s.ref}
                  href={
                    '/competitors/sellers/' +
                    encodeURIComponent(s.market) +
                    '/' +
                    encodeURIComponent(s.ref) +
                    '?sinceMs=' +
                    sinceMs +
                    '&untilMs=' +
                    untilMs
                  }
                >
                  {s.name} · {s.market === 'trendyol' ? 'Trendyol' : 'Hepsiburada'}
                </Link>
              ))}
            </div>
          ))}
        </div>
      )}
      <Link href="/watched-brands/sellers">Tüm marka satıcıları →</Link>
    </section>
  );
}
