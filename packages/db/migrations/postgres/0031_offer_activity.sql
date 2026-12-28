ALTER TABLE tracked_products ADD COLUMN current_seller_count integer;--> statement-breakpoint
ALTER TABLE tracked_products ADD COLUMN last_successful_scrape_at bigint;--> statement-breakpoint
ALTER TABLE tracked_products ADD COLUMN daily_claim_until bigint;--> statement-breakpoint
ALTER TABLE tracked_product_sellers ADD COLUMN last_offer_at bigint;--> statement-breakpoint
-- Only changes are archived. An unchanged successful look still advances the card clock.
WITH latest AS (
  SELECT p.id, o.observed_at, o.status,
    CASE WHEN o.status IN ('ok','noOffers') THEN greatest(o.observed_at,p.last_scraped_at)
         ELSE greatest(h.observed_at,p.last_seller_seen_at) END AS checked,
    coalesce(h.observed_at,o.observed_at) AS snapshot
  FROM tracked_products p
  JOIN LATERAL (
    SELECT observed_at, status FROM tracked_product_observations
    WHERE tracked_product_id=p.id ORDER BY observed_at DESC LIMIT 1
  ) o ON true
  LEFT JOIN LATERAL (
    SELECT observed_at FROM tracked_product_observations
    WHERE tracked_product_id=p.id AND status IN ('ok','noOffers')
    ORDER BY observed_at DESC LIMIT 1
  ) h ON o.status NOT IN ('ok','noOffers')
), stats AS (
  SELECT l.id,l.checked,
    CASE WHEN bool_or(o.status='ok' AND o.offered_stock IS DISTINCT FROM 0 AND nullif(trim(o.seller_ref),'') IS NULL)
         THEN NULL ELSE count(DISTINCT o.seller_ref) FILTER (WHERE o.status='ok' AND o.offered_stock IS DISTINCT FROM 0) END AS n
  FROM latest l JOIN tracked_product_observations o ON o.tracked_product_id=l.id
    AND o.observed_at=l.snapshot AND o.status IN ('ok','noOffers')
  GROUP BY l.id,l.checked
)
UPDATE tracked_products p SET last_successful_scrape_at=s.checked, current_seller_count=s.n
FROM stats s WHERE p.id=s.id;--> statement-breakpoint
WITH offers AS (
  SELECT tracked_product_id, seller_ref, max(observed_at) AS seen
  FROM tracked_product_observations WHERE status='ok' AND offered_stock IS DISTINCT FROM 0
  GROUP BY tracked_product_id, seller_ref
), latest AS (
  SELECT tracked_product_id, max(observed_at) AS moment
  FROM tracked_product_observations WHERE status IN ('ok','noOffers') GROUP BY tracked_product_id
)
UPDATE tracked_product_sellers t SET last_offer_at =
  CASE WHEN o.seen=l.moment THEN p.last_successful_scrape_at ELSE o.seen END
FROM offers o JOIN latest l USING (tracked_product_id) JOIN tracked_products p ON p.id=o.tracked_product_id
WHERE t.tracked_product_id=o.tracked_product_id AND t.seller_ref=o.seller_ref;
