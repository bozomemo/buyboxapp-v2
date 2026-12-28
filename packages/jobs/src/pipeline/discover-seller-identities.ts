import { sql } from 'drizzle-orm';
import { type AppDatabase, type competitorSellersRepo } from '@buybox/db';

// Capture before the look replaces the card. A failed check does not end a
// continuous presence. Keep the previous receipt for a compare-and-set on return.
export async function returningSellers(db: AppDatabase, market: string, refs: readonly string[]) {
  const result = new Map<string, number | null>();
  if (db.dialect !== 'postgres' || !refs.length) return result;
  const rows = await db.db.execute<{ ref: string; receipt: string | null }>(sql`
    SELECT s.seller_ref AS ref,a.updated_at AS receipt
    FROM competitor_sellers s
    LEFT JOIN app_settings a ON a.key='brand.identity.checked.'||s.id
    WHERE s.marketplace_code=${market} AND s.seller_ref IN (${sql.join(
      refs.map((ref) => sql`${ref}`),
      sql`,`,
    )})
    AND NOT EXISTS (SELECT 1 FROM competitor_seller_identities i WHERE i.competitor_seller_id=s.id)
    AND EXISTS (SELECT 1 FROM tracked_product_sellers t JOIN tracked_products p ON p.id=t.tracked_product_id
      WHERE t.seller_ref=s.seller_ref AND p.marketplace_code=s.marketplace_code
      HAVING count(*)>0 AND NOT bool_or(coalesce(p.is_active AND t.last_offer_at=p.last_successful_scrape_at,false)))`);
  for (const row of rows.rows) result.set(row.ref, row.receipt === null ? null : Number(row.receipt));
  return result;
}

// The upsert keeps an existing competitor's ID. Resolve by marketplace and ref instead.
// Only the first sighting or an observed return is eligible,
// so enabling discovery on an existing database does not backfill old accounts.
export async function queueNewSellerIdentities(
  db: AppDatabase,
  sellers: readonly competitorSellersRepo.SeenSeller[],
  now: number,
  returning: ReadonlyMap<string, number | null> = new Map(),
) {
  if (db.dialect !== 'postgres' || !sellers.length) return;
  const previous = [...returning]
    .filter(([, at]) => at !== null)
    .map(([ref, at]) => sql`(${ref}::text,${at}::bigint)`);
  const renewal = previous.length
    ? sql`DO UPDATE SET updated_at=excluded.updated_at
      WHERE app_settings.updated_at<excluded.updated_at AND EXISTS (
        SELECT 1 FROM new_accounts n WHERE n.receipt=app_settings.key
        AND (n.seller_ref,app_settings.updated_at) IN (${sql.join(previous, sql`,`)}))`
    : sql`DO NOTHING`;
  const accounts = sellers
    .filter((s) => s.sellerRef.trim() && ['trendyol', 'hepsiburada'].includes(s.marketplaceCode))
    .map(
      (s) => sql`(${s.marketplaceCode}::text, ${s.sellerRef}::text,${returning.has(s.sellerRef)}::boolean)`,
    );
  if (!accounts.length) return;
  await db.db.execute(sql`
    WITH observed(market,ref,returned) AS (VALUES ${sql.join(accounts, sql`, `)}),
    new_accounts AS (
      SELECT s.id,s.marketplace_code,s.seller_ref,'brand.identity.checked.'||s.id AS receipt
      FROM competitor_sellers s
      WHERE (s.marketplace_code, s.seller_ref) IN (SELECT market, ref FROM observed)
      AND EXISTS (SELECT 1 FROM tracked_product_sellers t JOIN tracked_products p ON p.id=t.tracked_product_id
           WHERE t.seller_ref=s.seller_ref AND p.marketplace_code=s.marketplace_code AND p.is_active
           AND t.last_offer_at=p.last_successful_scrape_at AND p.last_scraped_at=p.last_successful_scrape_at)
      AND (EXISTS (SELECT 1 FROM observed o WHERE o.market=s.marketplace_code AND o.ref=s.seller_ref AND o.returned)
           OR (SELECT min(t.first_seen_at)
           FROM tracked_product_sellers t JOIN tracked_products p ON p.id=t.tracked_product_id
           WHERE t.seller_ref=s.seller_ref AND p.marketplace_code=s.marketplace_code) = ${now})
      AND NOT EXISTS (SELECT 1 FROM competitor_seller_identities i WHERE i.competitor_seller_id=s.id)
      AND NOT EXISTS (SELECT 1 FROM job_queue j WHERE j.job_name='ResolveSellerIdentity'
        AND j.state IN ('ready','locked') AND j.payload::jsonb->>'marketplaceCode'=s.marketplace_code
        AND j.payload::jsonb->>'sellerRef'=s.seller_ref)
    ), inserted AS (
      INSERT INTO app_settings(key,value,updated_by,updated_at)
      SELECT receipt,'true','brand-discovery',${now} FROM new_accounts
      ON CONFLICT(key) ${renewal} RETURNING key
    )
    INSERT INTO job_queue(id,job_name,payload,priority,state,run_after,attempts,max_attempts,created_at,updated_at)
    SELECT gen_random_uuid()::text,'ResolveSellerIdentity',
      json_build_object('marketplaceCode',s.marketplace_code,'sellerRef',s.seller_ref)::text,
      0,'ready',${now},0,1,${now},${now}
    FROM inserted JOIN new_accounts s ON s.receipt=inserted.key`);
}
