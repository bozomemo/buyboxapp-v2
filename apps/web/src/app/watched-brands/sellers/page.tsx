import { getAppDb } from '@/lib/server/db';
import { CohortList } from './cohort-list';
import { isRange } from '@/components/brand-date/dates';
import { cohorts } from '@/lib/server/seller-period';
import { requirePermission } from '@/lib/server/auth/page-guard';
import { BrandSellersClient } from './brand-sellers-client';

export const dynamic = 'force-dynamic';

export default async function BrandSellersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requirePermission('view');
  if (!gate.ok) return gate.element;
  const { from, to, cohort, brand, market, scope } = await searchParams;
  const selected = cohorts.find((c) => c === cohort);
  if (
    selected &&
    getAppDb().dialect === 'postgres' &&
    typeof from === 'string' &&
    typeof to === 'string' &&
    isRange(from, to)
  )
    return (
      <CohortList
        range={{ from, to }}
        cohort={selected}
        scope={{
          all: scope === 'all',
          linked: scope === 'linked',
          brand: typeof brand === 'string' ? brand : undefined,
          market: typeof market === 'string' ? market : undefined,
        }}
      />
    );
  return <BrandSellersClient />;
}
