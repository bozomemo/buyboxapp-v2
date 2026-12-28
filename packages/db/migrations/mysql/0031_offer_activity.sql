ALTER TABLE tracked_products ADD COLUMN current_seller_count integer;--> statement-breakpoint
ALTER TABLE tracked_products ADD COLUMN last_successful_scrape_at bigint;--> statement-breakpoint
ALTER TABLE tracked_products ADD COLUMN daily_claim_until bigint;--> statement-breakpoint
ALTER TABLE tracked_product_sellers ADD COLUMN last_offer_at bigint;
