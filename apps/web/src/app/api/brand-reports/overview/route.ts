import { getAppDb } from '@/lib/server/db';
import { NextResponse } from 'next/server';
import { isRange, turkeyDate } from '@/components/brand-date/dates';
import { withPermission } from '@/lib/server/auth/guard';
import { readOverview } from '@/lib/server/overview';

export const GET = withPermission('view', async (request: Request) => {
  const params = new URL(request.url).searchParams;
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  if (!isRange(from, to) || from > turkeyDate(Date.now())) {
    return NextResponse.json({ error: 'Geçerli bir geçmiş dönem seçin.' }, { status: 400 });
  }
  if (getAppDb().dialect !== 'postgres')
    return NextResponse.json({ error: 'Dönem özeti bu veritabanında desteklenmiyor.' }, { status: 422 });
  const report = await readOverview(
    { from, to },
    {
      linked: params.get('scope') === 'linked',
      all: params.get('scope') === 'all',
      brand: params.get('brand') || undefined,
      market: params.get('market') || undefined,
    },
  );
  return NextResponse.json(report, { headers: { 'Cache-Control': 'private, no-store' } });
});
