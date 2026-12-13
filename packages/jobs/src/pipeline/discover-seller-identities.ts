import { sql } from 'drizzle-orm';
import { type AppDatabase, type competitorSellersRepo } from '@buybox/db';

// The upsert keeps an existing competitor's ID. Resolve by marketplace and ref instead.
// Presence is recorded before this call. Only the first tracked sighting is eligible,
// so enabling discovery on an existing database does not backfill old accounts.
export async function queueNewSellerIdentities(
  db: AppDatabase,
  sellers: readonly competitorSellersRepo.SeenSeller[],
  now: number,
) {
  if (db.dialect !== 'postgres' || !sellers.length) return;
  const accounts = sellers
    .filter((s) => s.sellerRef.trim() && ['trendyol', 'hepsiburada'].includes(s.marketplaceCode))
    .map((s) => sql`(${s.marketplaceCode}::text, ${s.sellerRef}::text)`);
  if (!accounts.length) return;
  await db.db.execute(sql`
    WITH observed(market,ref) AS (VALUES ${sql.join(accounts, sql`, `)}),
    new_accounts AS (
      SELECT s.id,s.marketplace_code,s.seller_ref,'brand.identity.checked.'||s.id AS receipt
      FROM competitor_sellers s
      WHERE (s.marketplace_code, s.seller_ref) IN (SELECT market, ref FROM observed)
      AND (SELECT min(t.first_seen_at)
           FROM tracked_product_sellers t JOIN tracked_products p ON p.id=t.tracked_product_id
           WHERE t.seller_ref=s.seller_ref AND p.marketplace_code=s.marketplace_code) = ${now}
      AND NOT EXISTS (SELECT 1 FROM competitor_seller_identities i WHERE i.competitor_seller_id=s.id)
      AND NOT EXISTS (SELECT 1 FROM job_queue j WHERE j.job_name='ResolveSellerIdentity'
        AND j.state IN ('ready','locked') AND j.payload::jsonb->>'marketplaceCode'=s.marketplace_code
        AND j.payload::jsonb->>'sellerRef'=s.seller_ref)
    ), inserted AS (
      INSERT INTO app_settings(key,value,updated_by,updated_at)
      SELECT receipt,'true','brand-discovery',${now} FROM new_accounts
      ON CONFLICT(key) DO NOTHING RETURNING key
    )
    INSERT INTO job_queue(id,job_name,payload,priority,state,run_after,attempts,max_attempts,created_at,updated_at)
    SELECT gen_random_uuid()::text,'ResolveSellerIdentity',
      json_build_object('marketplaceCode',s.marketplace_code,'sellerRef',s.seller_ref)::text,
      0,'ready',${now},0,1,${now},${now}
    FROM inserted JOIN new_accounts s ON s.receipt=inserted.key`);
}
