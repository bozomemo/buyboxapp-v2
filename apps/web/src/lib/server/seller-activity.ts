import { sql } from 'drizzle-orm';
import { postgresSchema, trackedProductsRepo, type AppDatabase } from '@buybox/db';
import { turkeyDate } from '@/components/brand-date/dates';

type Activity = {
  key: string;
  atStart: boolean;
  atEnd: boolean;
  today: boolean;
  current: boolean;
  duration: number;
};
export function classifyActivity(a: Activity) {
  return {
    joined: !a.atStart && a.atEnd,
    inactive: a.duration >= 86400000 && a.today && !a.current,
    hours: a.duration / 3600000,
  };
}

// Each successful scan replaces the set of sellers of one card. Union the
// intervals per storefront so simultaneous offers never multiply elapsed time.
export async function sellerActivity(
  db: AppDatabase,
  window: {
    sinceMs: number;
    untilMs: number;
    marketplaceCode?: string | undefined;
    watchedBrandIds?: string[] | undefined;
  },
  now: number,
) {
  const result = new Map<string, ReturnType<typeof classifyActivity>>();
  const end = Math.min(window.untilMs, now);
  if (db.dialect !== 'postgres' || window.sinceMs > end) return result;
  const today = Date.parse(turkeyDate(now) + 'T00:00:00+03:00');
  const p = postgresSchema.trackedProducts;
  const rows = await db.db.execute<Activity>(sql`
 WITH cards AS (
  SELECT id,marketplace_code, CASE WHEN is_active AND last_successful_scrape_at=last_scraped_at
    AND current_seller_count IS NOT NULL THEN last_successful_scrape_at ELSE 0 END AS checked FROM tracked_products WHERE true
  ${window.marketplaceCode ? sql`AND marketplace_code=${window.marketplaceCode}` : sql.empty()}
  ${window.watchedBrandIds ? sql`AND ${trackedProductsRepo.reportBrandWhere(p, window.watchedBrandIds, end)}` : sql.empty()}
 ), scans AS (
  SELECT max(c.checked) AS checked, o.tracked_product_id AS card, o.observed_at AS moment, c.marketplace_code AS market,
    array_agg(o.seller_ref) FILTER (WHERE o.status='ok' AND o.seller_ref IS NOT NULL AND o.offered_stock IS DISTINCT FROM 0) AS refs
  FROM tracked_product_observations o JOIN cards c ON c.id=o.tracked_product_id
  WHERE o.observed_at<=${now} AND o.status IN ('ok','noOffers')
  GROUP BY 2,3,4
 ), periods AS (
  SELECT *,lead(moment,1,${now + 1}::bigint) OVER (PARTITION BY card ORDER BY moment) AS next_at,
   max(moment) OVER (PARTITION BY card) AS last_scan FROM scans
 ), sellers AS (
  SELECT market||'::'||ref AS key,
   bool_or(moment<=${window.sinceMs} AND next_at>${window.sinceMs}) AS "atStart",
   bool_or(moment<=${end} AND next_at>${end}) AS "atEnd",
   bool_or(moment=last_scan) AS current,
   bool_and(checked>=${today}) FILTER(WHERE moment<=${end} AND next_at>${window.sinceMs}) AS today,
   range_agg(int8range(greatest(moment,${window.sinceMs}::bigint),least(next_at,${end + 1}::bigint),'[)'))
    FILTER(WHERE moment<=${end} AND next_at>${window.sinceMs}) AS spans
  FROM periods CROSS JOIN LATERAL unnest(refs) AS ref
  WHERE next_at>${window.sinceMs} GROUP BY 1
 )
 SELECT key,"atStart","atEnd",today,current,
  (SELECT sum(upper(r)-lower(r))::float8 FROM unnest(spans) r) duration
 FROM sellers WHERE spans IS NOT NULL`);
  for (const row of rows.rows) result.set(row.key, classifyActivity(row));
  return result;
}
