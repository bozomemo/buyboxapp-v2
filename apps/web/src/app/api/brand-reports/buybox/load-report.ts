import { dailyReports, selectedCards } from '@buybox/jobs';
import { getAppDb } from '@/lib/server/db';
import { isRange, turkeyDate } from '@/components/brand-date/dates';

// Downloads and single sends always rebuild the same server-side report.
export async function loadReport(from: unknown, to: unknown) {
  if (
    typeof from !== 'string' ||
    typeof to !== 'string' ||
    !isRange(from, to) ||
    to > turkeyDate(Date.now()) ||
    Date.parse(to) - Date.parse(from) > 30 * 86400000
  )
    return Response.json({ message: 'En fazla 31 gün seçin. Bitiş tarihi bugünü geçemez.' }, { status: 400 });
  const db = getAppDb();
  if (db.dialect !== 'postgres')
    return Response.json({ message: 'Buybox raporu PostgreSQL gerektirir.' }, { status: 400 });
  const days = await dailyReports(db, await selectedCards(db), from, to);
  return { days, filename: 'Buybox-' + from + '-' + to + '.xlsx' };
}
