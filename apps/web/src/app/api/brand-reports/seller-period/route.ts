import { getAppDb } from '@/lib/server/db';
import { NextResponse } from 'next/server';
import { withPermission } from '@/lib/server/auth/guard';
import { isRange } from '@/components/brand-date/dates';
import { sellerPeriod, cohorts } from '@/lib/server/seller-period';
export const GET = withPermission('view', async (request: Request) => {
  const p = new URL(request.url).searchParams,
    from = p.get('from') ?? '',
    to = p.get('to') ?? '';
  if (!isRange(from, to)) return NextResponse.json({ error: 'Geçersiz dönem.' }, { status: 400 });
  if (getAppDb().dialect !== 'postgres')
    return NextResponse.json({ error: 'Dönem özeti bu veritabanında desteklenmiyor.' }, { status: 422 });
  const report = await sellerPeriod(
    { from, to },
    {
      linked: p.get('scope') === 'linked',
      all: p.get('scope') === 'all',
      brand: p.get('brand') || undefined,
      market: p.get('market') || undefined,
    },
  );
  return NextResponse.json(Object.fromEntries(cohorts.map((k) => [k, report[k]?.length ?? null])));
});
