/**
 * Repositories for `tracked_products` and `tracked_product_observations` (doc 06 §12.2,
 * customer feedback 2026-08-25). See the doc comment on `trackedProducts` in
 * `schema/sqlite.ts` for why this is a wholly separate table from `listings` rather than a
 * listing row with the sale-facing fields left null.
 */
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  like,
  lte,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from 'drizzle-orm';
import type { AppDatabase } from '../client.js';
import { searchContains } from '../search.js';
import * as mysqlSchema from '../schema/mysql.js';
import * as postgresSchema from '../schema/postgres.js';
import * as sqliteSchema from '../schema/sqlite.js';
import { runDialect, withDialect } from '../with-dialect.js';

export interface TrackedProductRow {
  readonly id: string;
  readonly marketplaceCode: string;
  readonly productRef: string;
  readonly productUrl: string;
  readonly label: string;
  readonly isActive: boolean;
  readonly addedAt: number;
  readonly watchedBrandId?: string | null;
  readonly viaBrandRef?: boolean;
  readonly viaSearchTerm?: boolean;
  readonly brandName?: string | null;
  readonly brandRef?: string | null;
  readonly categoryRef?: string | null;
  readonly categoryName?: string | null;
  readonly ratingCount?: number | null;
  readonly ratingAverage?: number | null;
  readonly lastSweptAt?: number | null;
  /** Hash of the last stored offer set — see `recordTrackedProductLook`. */
  readonly lastOffersHash?: string | null;
  /** When the deep scrape last *looked*, which is not when it last *stored* anything. */
  readonly lastScrapedAt?: number | null;
  readonly currentSellerCount?: number | null;
  readonly lastSuccessfulScrapeAt?: number | null;
  /**
   * Whether the last successful look found anyone selling, and when a seller was last seen.
   * `null` means no successful look yet — a third state, not `false`.
   */
  readonly hasSellers?: boolean | null;
  readonly lastSellerSeenAt?: number | null;
  readonly barcode?: string | null;
  /**
   * Operator-set; puts the card in the brand module's İlanlar (doc 17 §4.1). No sweep writes it.
   *
   * The old per-card reference price (`reference_price*`) is deliberately not on this type: PSF
   * lives on the card's brand product now (doc 17 §2.5, `brand-products.ts`), and leaving the
   * columns off the row type is what stops a new reader of them from compiling.
   */
  readonly isFavourite?: boolean;
  readonly favouritedAt?: number | null;
  /**
   * Whether the card is linked to a brand product. Not a column: filled only by
   * `listProductsToScrape`, for the rotation weight (doc 17 §2.5).
   */
  readonly isLinked?: boolean;
}

/**
 * One product as a completed brand sweep saw it — the input to `upsertSweptProducts`.
 *
 * `viaBrandRef` / `viaSearchTerm` are the **union across both of the sweep's passes**, computed
 * by the caller before it writes. They are stored absolutely rather than OR'd into whatever was
 * there before, which is the whole point: a product that used to be attributed to the brand by
 * the marketplace and now is only found by name has *changed*, and an accumulating flag would
 * hide exactly that transition.
 */
export interface SweptProduct {
  readonly id: string;
  readonly marketplaceCode: string;
  readonly productRef: string;
  readonly productUrl: string;
  readonly label: string;
  readonly watchedBrandId: string;
  readonly viaBrandRef: boolean;
  readonly viaSearchTerm: boolean;
  readonly brandName: string | null;
  readonly brandRef: string | null;
  readonly categoryRef: string | null;
  readonly categoryName: string | null;
  readonly ratingCount: number | null;
  readonly ratingAverage: number | null;
  readonly sweptAt: number;
}

/**
 * Writes a completed sweep's products, inserting what is new and refreshing what is not.
 *
 * The ensure/update split follows `recordSeenSellers`' reasoning: some columns belong to the
 * sweep and some belong to the operator, and a sweep that overwrote the second kind would
 * silently undo a person's decision.
 *
 * | Column | On conflict | Why |
 * |---|---|---|
 * | `label` | **kept** | The operator may have renamed a product they added by link; the sweep's name is only a starting value |
 * | `is_active` | **kept** | Deactivating a product is an operator decision, and a nightly sweep must not resurrect it |
 * | `added_at` | **kept** | Earliest evidence we hold, same rule as `first_seen_at` |
 * | `watched_brand_id` | overwritten | Attribution follows the sweep that found it |
 * | `via_*`, category, rating, `product_url`, `last_swept_at` | overwritten | Sweep-owned observations of the marketplace's current state |
 *
 * Rows are inserted in chunks because a full brand is thousands of products (4,863 for Royal
 * Canin) and every driver has a parameter ceiling well below one statement of that size.
 */
export async function upsertSweptProducts(
  appDb: AppDatabase,
  products: readonly SweptProduct[],
): Promise<void> {
  if (products.length === 0) return;

  // Collapse duplicates within the batch: the same product legitimately appears in both of a
  // brand's passes, and an INSERT carrying the unique key twice fails on MySQL and Postgres
  // before the conflict clause is ever reached.
  const deduped = new Map<string, SweptProduct>();
  for (const product of products) {
    const key = `${product.marketplaceCode}::${product.productRef}`;
    const existing = deduped.get(key);
    deduped.set(
      key,
      existing === undefined
        ? product
        : // Two passes found it: the flags are the union, everything else is identical.
          {
            ...product,
            viaBrandRef: existing.viaBrandRef || product.viaBrandRef,
            viaSearchTerm: existing.viaSearchTerm || product.viaSearchTerm,
          },
    );
  }

  const rows = [...deduped.values()].map((product) => ({
    id: product.id,
    marketplaceCode: product.marketplaceCode,
    productRef: product.productRef,
    productUrl: product.productUrl,
    label: product.label,
    isActive: true,
    addedAt: product.sweptAt,
    watchedBrandId: product.watchedBrandId,
    viaBrandRef: product.viaBrandRef,
    viaSearchTerm: product.viaSearchTerm,
    brandName: product.brandName,
    brandRef: product.brandRef,
    categoryRef: product.categoryRef,
    categoryName: product.categoryName,
    ratingCount: product.ratingCount,
    ratingAverage: product.ratingAverage,
    lastSweptAt: product.sweptAt,
  }));

  const CHUNK = 200;
  for (let start = 0; start < rows.length; start += CHUNK) {
    const chunk = rows.slice(start, start + CHUNK);
    await runDialect(appDb, {
      sqlite: (db) =>
        db
          .insert(sqliteSchema.trackedProducts)
          .values(chunk)
          .onConflictDoUpdate({
            target: [sqliteSchema.trackedProducts.marketplaceCode, sqliteSchema.trackedProducts.productRef],
            set: {
              productUrl: sql`excluded.product_url`,
              watchedBrandId: sql`excluded.watched_brand_id`,
              viaBrandRef: sql`excluded.via_brand_ref`,
              viaSearchTerm: sql`excluded.via_search_term`,
              brandName: sql`excluded.brand_name`,
              brandRef: sql`excluded.brand_ref`,
              categoryRef: sql`excluded.category_ref`,
              categoryName: sql`excluded.category_name`,
              ratingCount: sql`excluded.rating_count`,
              ratingAverage: sql`excluded.rating_average`,
              lastSweptAt: sql`excluded.last_swept_at`,
            },
          }),
      postgres: (db) =>
        db
          .insert(postgresSchema.trackedProducts)
          .values(chunk)
          .onConflictDoUpdate({
            target: [
              postgresSchema.trackedProducts.marketplaceCode,
              postgresSchema.trackedProducts.productRef,
            ],
            set: {
              productUrl: sql`excluded.product_url`,
              watchedBrandId: sql`excluded.watched_brand_id`,
              viaBrandRef: sql`excluded.via_brand_ref`,
              viaSearchTerm: sql`excluded.via_search_term`,
              brandName: sql`excluded.brand_name`,
              brandRef: sql`excluded.brand_ref`,
              categoryRef: sql`excluded.category_ref`,
              categoryName: sql`excluded.category_name`,
              ratingCount: sql`excluded.rating_count`,
              ratingAverage: sql`excluded.rating_average`,
              lastSweptAt: sql`excluded.last_swept_at`,
            },
          }),
      mysql: (db) =>
        db
          .insert(mysqlSchema.trackedProducts)
          .values(chunk)
          .onDuplicateKeyUpdate({
            set: {
              productUrl: sql`values(product_url)`,
              watchedBrandId: sql`values(watched_brand_id)`,
              viaBrandRef: sql`values(via_brand_ref)`,
              viaSearchTerm: sql`values(via_search_term)`,
              brandName: sql`values(brand_name)`,
              brandRef: sql`values(brand_ref)`,
              categoryRef: sql`values(category_ref)`,
              categoryName: sql`values(category_name)`,
              ratingCount: sql`values(rating_count)`,
              ratingAverage: sql`values(rating_average)`,
              lastSweptAt: sql`values(last_swept_at)`,
            },
          }),
    });
  }
}

export async function addTrackedProduct(appDb: AppDatabase, row: TrackedProductRow): Promise<void> {
  await runDialect(appDb, {
    sqlite: (db) => db.insert(sqliteSchema.trackedProducts).values(row),
    postgres: (db) => db.insert(postgresSchema.trackedProducts).values(row),
    mysql: (db) => db.insert(mysqlSchema.trackedProducts).values(row),
  });
}

export async function listTrackedProducts(
  appDb: AppDatabase,
  options: { activeOnly?: boolean } = {},
): Promise<TrackedProductRow[]> {
  return withDialect(appDb, {
    sqlite: (db) =>
      db
        .select()
        .from(sqliteSchema.trackedProducts)
        .where(options.activeOnly ? eq(sqliteSchema.trackedProducts.isActive, true) : undefined),
    postgres: (db) =>
      db
        .select()
        .from(postgresSchema.trackedProducts)
        .where(options.activeOnly ? eq(postgresSchema.trackedProducts.isActive, true) : undefined),
    mysql: (db) =>
      db
        .select()
        .from(mysqlSchema.trackedProducts)
        .where(options.activeOnly ? eq(mysqlSchema.trackedProducts.isActive, true) : undefined),
  });
}

export async function findTrackedProductByRef(
  appDb: AppDatabase,
  marketplaceCode: string,
  productRef: string,
): Promise<TrackedProductRow | undefined> {
  return withDialect(appDb, {
    sqlite: async (db) =>
      (
        await db
          .select()
          .from(sqliteSchema.trackedProducts)
          .where(
            and(
              eq(sqliteSchema.trackedProducts.marketplaceCode, marketplaceCode),
              eq(sqliteSchema.trackedProducts.productRef, productRef),
            ),
          )
      )[0],
    postgres: async (db) =>
      (
        await db
          .select()
          .from(postgresSchema.trackedProducts)
          .where(
            and(
              eq(postgresSchema.trackedProducts.marketplaceCode, marketplaceCode),
              eq(postgresSchema.trackedProducts.productRef, productRef),
            ),
          )
      )[0],
    mysql: async (db) =>
      (
        await db
          .select()
          .from(mysqlSchema.trackedProducts)
          .where(
            and(
              eq(mysqlSchema.trackedProducts.marketplaceCode, marketplaceCode),
              eq(mysqlSchema.trackedProducts.productRef, productRef),
            ),
          )
      )[0],
  });
}

/**
 * The tracked Hepsiburada variants whose stored page is the parent product `parentRef` — the
 * `/{slug}-pm-{parentRef}` form the catalogue sweep writes for every Hepsiburada row. Lets a
 * `-pm-` link copied from this app's own screen be resolved to the variant it was shown for,
 * when exactly one variant shares that parent; with several, the link alone cannot say which.
 */
export async function findHepsiburadaVariantsByParent(
  appDb: AppDatabase,
  parentRef: string,
): Promise<TrackedProductRow[]> {
  // The id is `[A-Za-z0-9]+` by the time it reaches here (`hepsiburadaParentRef`), so it
  // carries no LIKE wildcard. It must end the path, or be followed by a query or a slash.
  const patterns = [`%-pm-${parentRef}`, `%-pm-${parentRef}?%`, `%-pm-${parentRef}/%`];
  return withDialect(appDb, {
    sqlite: (db) =>
      db
        .select()
        .from(sqliteSchema.trackedProducts)
        .where(
          and(
            eq(sqliteSchema.trackedProducts.marketplaceCode, 'hepsiburada'),
            or(...patterns.map((pattern) => like(sqliteSchema.trackedProducts.productUrl, pattern))),
          ),
        ),
    postgres: (db) =>
      db
        .select()
        .from(postgresSchema.trackedProducts)
        .where(
          and(
            eq(postgresSchema.trackedProducts.marketplaceCode, 'hepsiburada'),
            or(...patterns.map((pattern) => like(postgresSchema.trackedProducts.productUrl, pattern))),
          ),
        ),
    mysql: (db) =>
      db
        .select()
        .from(mysqlSchema.trackedProducts)
        .where(
          and(
            eq(mysqlSchema.trackedProducts.marketplaceCode, 'hepsiburada'),
            or(...patterns.map((pattern) => like(mysqlSchema.trackedProducts.productUrl, pattern))),
          ),
        ),
  }) as Promise<TrackedProductRow[]>;
}

/**
 * The tracked product a caller is writing about is no longer in the table.
 *
 * A distinct type rather than a bare `Error`, because the two things it can mean are not equally
 * the caller's fault and must not be handled alike:
 *
 * - **a bug** — an id that was never valid, which should still fail loudly;
 * - **a removal mid-run** — the operator deleted the row from the list screen (§12.2) while a
 *   scrape that had already read it was still working. Whole-brand runs take *hours*
 *   (`ScrapeBrandSellers`), so the window is wide open, and a person tidying away dead products
 *   while a sweep runs is ordinary use, not misuse.
 *
 * Until 2026-09-12 both were one untyped throw, so the second killed the job: the live install
 * lost three consecutive `ScrapeBrandSellers` attempts on 2026-09-11 — a 605-product brand
 * abandoned each time — because the operator deleted three failing products, thirteen seconds
 * apart, while the run walked past them. Nothing was wrong with the scrape or the data.
 */
export class TrackedProductRemovedError extends Error {
  constructor(readonly trackedProductId: string) {
    super(`recordTrackedProductLook: tracked product ${trackedProductId} is no longer in the table`);
    this.name = 'TrackedProductRemovedError';
  }
}

export async function getTrackedProduct(
  appDb: AppDatabase,
  id: string,
): Promise<TrackedProductRow | undefined> {
  return withDialect(appDb, {
    sqlite: async (db) =>
      (
        await db.select().from(sqliteSchema.trackedProducts).where(eq(sqliteSchema.trackedProducts.id, id))
      )[0],
    postgres: async (db) =>
      (
        await db
          .select()
          .from(postgresSchema.trackedProducts)
          .where(eq(postgresSchema.trackedProducts.id, id))
      )[0],
    mysql: async (db) =>
      (await db.select().from(mysqlSchema.trackedProducts).where(eq(mysqlSchema.trackedProducts.id, id)))[0],
  });
}

/** Set by the operator removing a tracked product from the list (doc 06 §12.2) — a hard
 * delete, since its observation history has no other purpose once tracking stops. */
export async function deleteTrackedProduct(appDb: AppDatabase, id: string): Promise<void> {
  await runDialect(appDb, {
    sqlite: (db) => db.delete(sqliteSchema.trackedProducts).where(eq(sqliteSchema.trackedProducts.id, id)),
    postgres: (db) =>
      db.delete(postgresSchema.trackedProducts).where(eq(postgresSchema.trackedProducts.id, id)),
    mysql: (db) => db.delete(mysqlSchema.trackedProducts).where(eq(mysqlSchema.trackedProducts.id, id)),
  });
}

/**
 * Deletes the products a watched brand's sweep brought in, for "Kaldır — bulduğu ürünleri de sil"
 * (review 2026-11-25 Y12). Removing a brand only nulls `watched_brand_id`, which left a wrongly
 * added brand's thousands of products tracked and scraped with no way to clear them in bulk.
 *
 * Two kinds are **kept**, because each is an operator decision this does not get to reverse: a
 * product linked to a brand product (it carries a PSF and feeds the band alarm) and a favourite.
 * History goes with the deleted rows, as it does for a single delete — tracking has stopped.
 */
export async function deleteUnlinkedBrandProducts(
  appDb: AppDatabase,
  watchedBrandId: string,
): Promise<{ deleted: number; kept: number }> {
  const rows = (await withDialect(appDb, {
    sqlite: (db) => {
      const t = sqliteSchema.trackedProducts;
      const c = sqliteSchema.brandProductCards;
      return db
        .select({ id: t.id, isFavourite: t.isFavourite, cardId: c.id })
        .from(t)
        .leftJoin(c, eq(c.trackedProductId, t.id))
        .where(eq(t.watchedBrandId, watchedBrandId));
    },
    postgres: (db) => {
      const t = postgresSchema.trackedProducts;
      const c = postgresSchema.brandProductCards;
      return db
        .select({ id: t.id, isFavourite: t.isFavourite, cardId: c.id })
        .from(t)
        .leftJoin(c, eq(c.trackedProductId, t.id))
        .where(eq(t.watchedBrandId, watchedBrandId));
    },
    mysql: (db) => {
      const t = mysqlSchema.trackedProducts;
      const c = mysqlSchema.brandProductCards;
      return db
        .select({ id: t.id, isFavourite: t.isFavourite, cardId: c.id })
        .from(t)
        .leftJoin(c, eq(c.trackedProductId, t.id))
        .where(eq(t.watchedBrandId, watchedBrandId));
    },
  })) as { id: string; isFavourite: boolean | number; cardId: string | null }[];

  const doomed = rows.filter((row) => row.cardId === null && !row.isFavourite).map((row) => row.id);
  // Chunked: a brand of thousands would exceed SQLite's bound-parameter limit in one IN list.
  for (let i = 0; i < doomed.length; i += 500) {
    const chunk = doomed.slice(i, i + 500);
    await runDialect(appDb, {
      sqlite: (db) => db.delete(sqliteSchema.trackedProducts).where(inArray(sqliteSchema.trackedProducts.id, chunk)),
      postgres: (db) =>
        db.delete(postgresSchema.trackedProducts).where(inArray(postgresSchema.trackedProducts.id, chunk)),
      mysql: (db) => db.delete(mysqlSchema.trackedProducts).where(inArray(mysqlSchema.trackedProducts.id, chunk)),
    });
  }
  return { deleted: doomed.length, kept: new Set(rows.map((row) => row.id)).size - doomed.length };
}

export interface TrackedProductObservationRow {
  readonly id: string;
  readonly trackedProductId: string;
  readonly observedAt: number;
  /** `noOffers` is a look that succeeded and found nobody selling — never a failure. */
  readonly status: 'ok' | 'noOffers' | 'parseFailed' | 'fetchFailed';
  readonly rank: number | null;
  readonly sellerName: string | null;
  readonly sellerRef: string | null;
  readonly price: bigint | null;
  readonly finalPrice: bigint | null;
  readonly offeredStock: number | null;
  /**
   * The rest of the offer (2026-09-03). Optional on the interface rather than required-nullable
   * so the rows written before the columns existed, and the fixtures built by hand, keep
   * type-checking — `undefined` here means "this caller had nothing to say", which the insert
   * turns into the same `NULL` a read gives back. The scrape always sets all five.
   */
  readonly sellerRating?: number | null;
  readonly dispatchTime?: number | null;
  readonly hasPromotion?: boolean | null;
  readonly promotionText?: string | null;
  readonly listingRef?: string | null;
}

/**
 * Inserts offer rows verbatim, one per offer (or one status-only row on failure).
 *
 * Callers that scrape should use `recordTrackedProductLook` instead, which decides whether the
 * look is worth storing at all. This stays exported for the paths that already know the answer
 * — a failure row, a backfill, a test fixture.
 */
export async function insertTrackedProductObservations(
  appDb: AppDatabase,
  rows: readonly TrackedProductObservationRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await runDialect(appDb, {
    sqlite: (db) => db.insert(sqliteSchema.trackedProductObservations).values([...rows]),
    postgres: (db) => db.insert(postgresSchema.trackedProductObservations).values([...rows]),
    mysql: (db) => db.insert(mysqlSchema.trackedProductObservations).values([...rows]),
  });
}

/**
 * One completed look at one tracked product: the offers, and whether they differ from last time.
 *
 * `offersHash` is `null` for a **failed** look. A failure is always stored (its status row is
 * the record that we tried and could not read the page) and never touches the stored hash — if
 * a fetch failure cleared it, the next successful look would look like a change and store a
 * duplicate offer set, turning every transient network error into a fake price event.
 */
export interface TrackedProductLook {
  readonly trackedProductId: string;
  readonly observedAt: number;
  readonly offersHash: string | null;
  readonly rows: readonly TrackedProductObservationRow[];
}

/**
 * Stores a look, writing its offer rows **only when the offer set actually changed** (Faz 4,
 * 2026-08-28) — the `scrape_runs.payload_hash` trade from `competitor_observations`, applied
 * here now that a brand sweep can put thousands of products behind this job rather than the
 * few dozen the table was designed around. See the doc comment on `trackedProducts.lastOffersHash`.
 *
 * Always advances `last_scraped_at`, changed or not: "we looked" and "we saw something new" are
 * different facts, and a screen that reads the newest observation as the last look would report
 * a stable product as an unchecked one.
 *
 * `last_scraped_at` is guarded rather than assigned, like `competitor_sellers.last_seen_at`:
 * scrapes can finish out of order (a retry of an older cycle landing after a newer one), and a
 * "last looked at" that goes backwards would make the staleness reading oscillate. The hash is
 * written unguarded — it describes the rows just stored, and on the out-of-order path the newer
 * look has already stored its own.
 *
 * Returns whether anything was stored, so a caller can count real changes rather than looks.
 *
 * Throws `TrackedProductRemovedError` if the row is no longer there — which a long-running
 * caller must expect rather than treat as a bug. See that class.
 */
export async function recordTrackedProductLook(
  appDb: AppDatabase,
  look: TrackedProductLook,
): Promise<{ readonly changed: boolean }> {
  const previous = await getTrackedProduct(appDb, look.trackedProductId);
  // Still never a silent no-op — the FK would reject the rows anyway — but a *typed* refusal, so
  // a caller that read the row minutes ago can tell "it was removed while I worked" apart from
  // its own bug. See `TrackedProductRemovedError`.
  if (!previous) {
    throw new TrackedProductRemovedError(look.trackedProductId);
  }

  const failed = look.offersHash === null;
  const changed = failed || look.offersHash !== (previous.lastOffersHash ?? null);

  /**
   * Availability, derived from the look's own rows rather than from what was stored.
   *
   * It has to be the rows, because a look whose offer set has not moved stores nothing at all —
   * and "we looked and the same three sellers were there" is exactly the case where the flag
   * must stay `true`. Read off `look.rows` it is correct whether or not the batch was written.
   *
   * A **failed** look leaves both fields alone. A page we could not read is not evidence that
   * nobody is selling, and writing `false` there would turn every network blip into a
   * lost-shelf finding.
   */
  const offers = look.rows.filter((row) => row.status === 'ok' && row.offeredStock !== 0);
  const currentSellerCount = offers.some((row) => !row.sellerRef?.trim())
    ? null
    : new Set(offers.map((row) => row.sellerRef)).size;
  const snapshot = (t: TrackedSchema) => ({
    dailyClaimUntil: null,
    ...(failed
      ? {}
      : {
          currentSellerCount: sql`case when ${t.lastSuccessfulScrapeAt} > ${look.observedAt} then ${t.currentSellerCount} else ${currentSellerCount} end`,
          lastSuccessfulScrapeAt: sql`case when ${t.lastSuccessfulScrapeAt} > ${look.observedAt} then ${t.lastSuccessfulScrapeAt} else ${look.observedAt} end`,
        }),
  });
  const hasSellers = failed ? null : look.rows.some((row) => row.status === 'ok');

  if (changed) {
    await insertTrackedProductObservations(appDb, look.rows);
  }

  await runDialect(appDb, {
    sqlite: (db) =>
      db
        .update(sqliteSchema.trackedProducts)
        .set({
          ...snapshot(sqliteSchema.trackedProducts),
          lastScrapedAt: sql`max(coalesce(${sqliteSchema.trackedProducts.lastScrapedAt}, 0), ${look.observedAt})`,
          ...(failed ? {} : { lastOffersHash: look.offersHash }),
          ...(hasSellers === null ? {} : { hasSellers }),
          // Only ever moves forward, and only on a look that saw somebody: this is
          // "when was a seller last on the page", not "when did we last look". Guarded
          // like `lastScrapedAt`, because a retry of an older cycle can land after a
          // newer one and a timestamp that goes backwards makes the age oscillate.
          ...(hasSellers
            ? {
                lastSellerSeenAt: sql`max(coalesce(${sqliteSchema.trackedProducts.lastSellerSeenAt}, 0), ${look.observedAt})`,
              }
            : {}),
        })
        .where(eq(sqliteSchema.trackedProducts.id, look.trackedProductId)),
    postgres: (db) =>
      db
        .update(postgresSchema.trackedProducts)
        .set({
          ...snapshot(postgresSchema.trackedProducts),
          lastScrapedAt: sql`greatest(coalesce(${postgresSchema.trackedProducts.lastScrapedAt}, 0), ${look.observedAt})`,
          ...(failed ? {} : { lastOffersHash: look.offersHash }),
          ...(hasSellers === null ? {} : { hasSellers }),
          // Only ever moves forward, and only on a look that saw somebody: this is
          // "when was a seller last on the page", not "when did we last look". Guarded
          // like `lastScrapedAt`, because a retry of an older cycle can land after a
          // newer one and a timestamp that goes backwards makes the age oscillate.
          ...(hasSellers
            ? {
                lastSellerSeenAt: sql`greatest(coalesce(${postgresSchema.trackedProducts.lastSellerSeenAt}, 0), ${look.observedAt})`,
              }
            : {}),
        })
        .where(eq(postgresSchema.trackedProducts.id, look.trackedProductId)),
    mysql: (db) =>
      db
        .update(mysqlSchema.trackedProducts)
        .set({
          ...snapshot(mysqlSchema.trackedProducts),
          lastScrapedAt: sql`greatest(coalesce(${mysqlSchema.trackedProducts.lastScrapedAt}, 0), ${look.observedAt})`,
          ...(failed ? {} : { lastOffersHash: look.offersHash }),
          ...(hasSellers === null ? {} : { hasSellers }),
          // Only ever moves forward, and only on a look that saw somebody: this is
          // "when was a seller last on the page", not "when did we last look". Guarded
          // like `lastScrapedAt`, because a retry of an older cycle can land after a
          // newer one and a timestamp that goes backwards makes the age oscillate.
          ...(hasSellers
            ? {
                lastSellerSeenAt: sql`greatest(coalesce(${mysqlSchema.trackedProducts.lastSellerSeenAt}, 0), ${look.observedAt})`,
              }
            : {}),
        })
        .where(eq(mysqlSchema.trackedProducts.id, look.trackedProductId)),
  });

  if (!failed) {
    await recordSellerPresence(appDb, look);
  }

  return { changed };
}

/**
 * Upserts one `tracked_product_sellers` row per distinct seller of a successful look (2026-11-08,
 * seller filters spec §4.2). Runs whether or not the offer set changed — that is the point of
 * the table: the archive is change-only, so "seen in the last 30 days" has to be recorded here.
 *
 * Only `status = 'ok'` rows with a `seller_ref` count; a `noOffers` look therefore writes
 * nothing. `last_seen_at` only moves forward, like `last_scraped_at`, so a retry of an older
 * cycle landing late cannot pull a seller out of the window.
 */
async function recordSellerPresence(appDb: AppDatabase, look: TrackedProductLook): Promise<void> {
  const refs = [
    ...new Set(
      look.rows
        .filter((row) => row.status === 'ok' && row.sellerRef !== null && row.sellerRef !== undefined)
        .map((row) => row.sellerRef as string),
    ),
  ];
  if (refs.length === 0) return;
  const liveRefs = new Set(
    look.rows.filter((r) => r.status === 'ok' && r.offeredStock !== 0).map((r) => r.sellerRef),
  );
  const values = refs.map((sellerRef) => ({
    lastOfferAt: liveRefs.has(sellerRef) ? look.observedAt : null,
    trackedProductId: look.trackedProductId,
    sellerRef,
    firstSeenAt: look.observedAt,
    lastSeenAt: look.observedAt,
  }));
  await runDialect(appDb, {
    sqlite: (db) =>
      db
        .insert(sqliteSchema.trackedProductSellers)
        .values(values)
        .onConflictDoUpdate({
          target: [
            sqliteSchema.trackedProductSellers.trackedProductId,
            sqliteSchema.trackedProductSellers.sellerRef,
          ],
          set: {
            lastOfferAt: sql`case when excluded.last_offer_at is not null and (${sqliteSchema.trackedProductSellers.lastOfferAt} is null or excluded.last_offer_at>${sqliteSchema.trackedProductSellers.lastOfferAt}) then excluded.last_offer_at else ${sqliteSchema.trackedProductSellers.lastOfferAt} end`,
            lastSeenAt: sql`max(${sqliteSchema.trackedProductSellers.lastSeenAt}, excluded.last_seen_at)`,
          },
        }),
    postgres: (db) =>
      db
        .insert(postgresSchema.trackedProductSellers)
        .values(values)
        .onConflictDoUpdate({
          target: [
            postgresSchema.trackedProductSellers.trackedProductId,
            postgresSchema.trackedProductSellers.sellerRef,
          ],
          set: {
            lastOfferAt: sql`case when excluded.last_offer_at is not null and (${postgresSchema.trackedProductSellers.lastOfferAt} is null or excluded.last_offer_at>${postgresSchema.trackedProductSellers.lastOfferAt}) then excluded.last_offer_at else ${postgresSchema.trackedProductSellers.lastOfferAt} end`,
            lastSeenAt: sql`greatest(${postgresSchema.trackedProductSellers.lastSeenAt}, excluded.last_seen_at)`,
          },
        }),
    mysql: (db) =>
      db
        .insert(mysqlSchema.trackedProductSellers)
        .values(values)
        .onDuplicateKeyUpdate({
          set: {
            lastOfferAt: sql`case when values(last_offer_at) is not null and (${mysqlSchema.trackedProductSellers.lastOfferAt} is null or values(last_offer_at)>${mysqlSchema.trackedProductSellers.lastOfferAt}) then values(last_offer_at) else ${mysqlSchema.trackedProductSellers.lastOfferAt} end`,
            lastSeenAt: sql`greatest(${mysqlSchema.trackedProductSellers.lastSeenAt}, values(last_seen_at))`,
          },
        }),
  });
}

/** Every seller a tracked product has had, by `seller_ref` (tests and diagnostics). */
export async function listTrackedProductSellers(
  appDb: AppDatabase,
  trackedProductId: string,
): Promise<{ sellerRef: string; firstSeenAt: number; lastSeenAt: number }[]> {
  return withDialect(appDb, {
    sqlite: (db) => {
      const t = sqliteSchema.trackedProductSellers;
      return db
        .select({ sellerRef: t.sellerRef, firstSeenAt: t.firstSeenAt, lastSeenAt: t.lastSeenAt })
        .from(t)
        .where(eq(t.trackedProductId, trackedProductId))
        .orderBy(asc(t.sellerRef));
    },
    postgres: (db) => {
      const t = postgresSchema.trackedProductSellers;
      return db
        .select({ sellerRef: t.sellerRef, firstSeenAt: t.firstSeenAt, lastSeenAt: t.lastSeenAt })
        .from(t)
        .where(eq(t.trackedProductId, trackedProductId))
        .orderBy(asc(t.sellerRef));
    },
    mysql: (db) => {
      const t = mysqlSchema.trackedProductSellers;
      return db
        .select({ sellerRef: t.sellerRef, firstSeenAt: t.firstSeenAt, lastSeenAt: t.lastSeenAt })
        .from(t)
        .where(eq(t.trackedProductId, trackedProductId))
        .orderBy(asc(t.sellerRef));
    },
  });
}

/**
 * Every offer of every look since `sinceMs`, oldest first — the detail screen's whole payload
 * (doc 06 §12.2): the newest look is its "all sellers now" table and the looks before it are the
 * per-seller price history.
 *
 * Reading the window in one query rather than a look-at-a-time is what makes the per-seller
 * series possible at all: a seller that disappears from the page has no row in the newer looks,
 * and there is no other way to notice that than to have the older ones in hand. The window is
 * the caller's to bound; the tracked set is operator-curated and small (see the doc comment on
 * `trackedProductObservations` in `schema/sqlite.ts`).
 */
export async function trackedProductObservationsSince(
  appDb: AppDatabase,
  trackedProductId: string,
  sinceMs: number,
  untilMs?: number,
): Promise<TrackedProductObservationRow[]> {
  return withDialect(appDb, {
    sqlite: (db) =>
      db
        .select()
        .from(sqliteSchema.trackedProductObservations)
        .where(
          and(
            eq(sqliteSchema.trackedProductObservations.trackedProductId, trackedProductId),
            gte(sqliteSchema.trackedProductObservations.observedAt, sinceMs),
            untilMs === undefined ? undefined : lte(sqliteSchema.trackedProductObservations.observedAt, untilMs),
          ),
        )
        .orderBy(
          asc(sqliteSchema.trackedProductObservations.observedAt),
          asc(sqliteSchema.trackedProductObservations.rank),
        ),
    postgres: (db) =>
      db
        .select()
        .from(postgresSchema.trackedProductObservations)
        .where(
          and(
            eq(postgresSchema.trackedProductObservations.trackedProductId, trackedProductId),
            gte(postgresSchema.trackedProductObservations.observedAt, sinceMs),
            untilMs === undefined ? undefined : lte(postgresSchema.trackedProductObservations.observedAt, untilMs),
          ),
        )
        .orderBy(
          asc(postgresSchema.trackedProductObservations.observedAt),
          asc(postgresSchema.trackedProductObservations.rank),
        ),
    mysql: (db) =>
      db
        .select()
        .from(mysqlSchema.trackedProductObservations)
        .where(
          and(
            eq(mysqlSchema.trackedProductObservations.trackedProductId, trackedProductId),
            gte(mysqlSchema.trackedProductObservations.observedAt, sinceMs),
            untilMs === undefined ? undefined : lte(mysqlSchema.trackedProductObservations.observedAt, untilMs),
          ),
        )
        .orderBy(
          asc(mysqlSchema.trackedProductObservations.observedAt),
          asc(mysqlSchema.trackedProductObservations.rank),
        ),
  }) as Promise<TrackedProductObservationRow[]>;
}

/** The latest look's offers (or its lone failure row) — the list screen's "current price/rank". */
export async function latestTrackedProductObservations(
  appDb: AppDatabase,
  trackedProductId: string,
): Promise<TrackedProductObservationRow[]> {
  const current = await latestTrackedProductObservationsFor(appDb, [trackedProductId]);
  return current.get(trackedProductId) ?? [];
}

/**
 * Retention for `tracked_product_observations` (doc 05 §10).
 *
 * This table had no window until 2026-08-26 and grew without bound. It is written more densely
 * than `competitor_observations`, not less: there is no change-detection hash here, so **every**
 * offer of **every** successful look is stored (doc 05 §5 explains why that trade is acceptable
 * for a small, operator-curated set). The detail screen also reads a whole 30-day window per
 * view, so the window bounds a read cost as well as a write one.
 *
 * There is no proof-of-look row to preserve here, unlike `scrape_runs` — a failed look writes
 * its own row in this same table — so pruning is a plain cutoff.
 */
export async function pruneTrackedProductObservations(appDb: AppDatabase, cutoffMs: number): Promise<void> {
  await runDialect(appDb, {
    sqlite: (db) =>
      db
        .delete(sqliteSchema.trackedProductObservations)
        .where(lte(sqliteSchema.trackedProductObservations.observedAt, cutoffMs)),
    postgres: (db) =>
      db
        .delete(postgresSchema.trackedProductObservations)
        .where(lte(postgresSchema.trackedProductObservations.observedAt, cutoffMs)),
    mysql: (db) =>
      db
        .delete(mysqlSchema.trackedProductObservations)
        .where(lte(mysqlSchema.trackedProductObservations.observedAt, cutoffMs)),
  });
}

// --------------------------------------------------------------- rating history (doc 06)

export interface TrackedProductMetricRow {
  readonly id: string;
  readonly trackedProductId: string;
  readonly observedAt: number;
  readonly ratingCount: number | null;
  readonly ratingAverage: number | null;
}

/** Chunk size for `IN (...)` lookups — the same ceiling `upsertSweptProducts` writes at. */
const LOOKUP_CHUNK = 200;

/**
 * The tracked-product rows for a set of marketplace product refs, keyed by ref.
 *
 * Exists so a sweep can tell what it is about to change *before* it changes it: the rating
 * history's change detection compares the incoming count against the one already on the row,
 * and `tracked_products.rating_count` is the cheapest place that value lives. Chunked, because
 * a brand is thousands of refs and every driver has a parameter ceiling well below that.
 */
export async function findTrackedProductsByRefs(
  appDb: AppDatabase,
  marketplaceCode: string,
  productRefs: readonly string[],
): Promise<Map<string, TrackedProductRow>> {
  const found = new Map<string, TrackedProductRow>();
  for (let start = 0; start < productRefs.length; start += LOOKUP_CHUNK) {
    const chunk = productRefs.slice(start, start + LOOKUP_CHUNK);
    if (chunk.length === 0) continue;
    const rows = (await withDialect(appDb, {
      sqlite: (db) =>
        db
          .select()
          .from(sqliteSchema.trackedProducts)
          .where(
            and(
              eq(sqliteSchema.trackedProducts.marketplaceCode, marketplaceCode),
              inArray(sqliteSchema.trackedProducts.productRef, chunk),
            ),
          ),
      postgres: (db) =>
        db
          .select()
          .from(postgresSchema.trackedProducts)
          .where(
            and(
              eq(postgresSchema.trackedProducts.marketplaceCode, marketplaceCode),
              inArray(postgresSchema.trackedProducts.productRef, chunk),
            ),
          ),
      mysql: (db) =>
        db
          .select()
          .from(mysqlSchema.trackedProducts)
          .where(
            and(
              eq(mysqlSchema.trackedProducts.marketplaceCode, marketplaceCode),
              inArray(mysqlSchema.trackedProducts.productRef, chunk),
            ),
          ),
    })) as TrackedProductRow[];
    for (const row of rows) found.set(row.productRef, row);
  }
  return found;
}

export interface MetricSample {
  readonly id: string;
  readonly trackedProductId: string;
  readonly observedAt: number;
  readonly ratingCount: number | null;
  readonly ratingAverage: number | null;
  /**
   * The count already on the product row, before this sweep overwrote it. `undefined` for a
   * product this sweep is seeing for the first time.
   */
  readonly previousRatingCount: number | null | undefined;
}

/**
 * Appends rating history, writing **only** the samples whose count actually moved.
 *
 * This is the change detection the brand sweep needs to stay affordable. A daily sweep over two
 * brands is ~5,750 products; storing a row each would be over two million rows a year, almost
 * all of them saying "unchanged". A rating count moves slowly, so writing only transitions
 * collapses that by orders of magnitude and loses nothing: the series is a step function, and
 * each row's value holds until the next row.
 *
 * A product's **first** sample is always written when it has a readable count, so a series
 * starts at a known point rather than at whatever the second reading happened to be.
 *
 * A sample whose count is `null` is never written: that is our failure to read the page, not an
 * event in the product's life, and recording it would put a fake dip in every series.
 */
export async function recordTrackedProductMetrics(
  appDb: AppDatabase,
  samples: readonly MetricSample[],
): Promise<number> {
  const changed = samples.filter(
    (sample) => sample.ratingCount !== null && sample.ratingCount !== sample.previousRatingCount,
  );
  if (changed.length === 0) return 0;

  const rows = changed.map((sample) => ({
    id: sample.id,
    trackedProductId: sample.trackedProductId,
    observedAt: sample.observedAt,
    ratingCount: sample.ratingCount,
    ratingAverage: sample.ratingAverage,
  }));

  for (let start = 0; start < rows.length; start += LOOKUP_CHUNK) {
    const chunk = rows.slice(start, start + LOOKUP_CHUNK);
    await runDialect(appDb, {
      sqlite: (db) => db.insert(sqliteSchema.trackedProductMetrics).values(chunk),
      postgres: (db) => db.insert(postgresSchema.trackedProductMetrics).values(chunk),
      mysql: (db) => db.insert(mysqlSchema.trackedProductMetrics).values(chunk),
    });
  }
  return rows.length;
}

/** One product's rating series since `sinceMs`, oldest first — the detail screen's sparkline. */
export async function trackedProductMetricsSince(
  appDb: AppDatabase,
  trackedProductId: string,
  sinceMs: number,
): Promise<TrackedProductMetricRow[]> {
  return withDialect(appDb, {
    sqlite: (db) =>
      db
        .select()
        .from(sqliteSchema.trackedProductMetrics)
        .where(
          and(
            eq(sqliteSchema.trackedProductMetrics.trackedProductId, trackedProductId),
            gte(sqliteSchema.trackedProductMetrics.observedAt, sinceMs),
          ),
        )
        .orderBy(asc(sqliteSchema.trackedProductMetrics.observedAt)),
    postgres: (db) =>
      db
        .select()
        .from(postgresSchema.trackedProductMetrics)
        .where(
          and(
            eq(postgresSchema.trackedProductMetrics.trackedProductId, trackedProductId),
            gte(postgresSchema.trackedProductMetrics.observedAt, sinceMs),
          ),
        )
        .orderBy(asc(postgresSchema.trackedProductMetrics.observedAt)),
    mysql: (db) =>
      db
        .select()
        .from(mysqlSchema.trackedProductMetrics)
        .where(
          and(
            eq(mysqlSchema.trackedProductMetrics.trackedProductId, trackedProductId),
            gte(mysqlSchema.trackedProductMetrics.observedAt, sinceMs),
          ),
        )
        .orderBy(asc(mysqlSchema.trackedProductMetrics.observedAt)),
  }) as Promise<TrackedProductMetricRow[]>;
}

/**
 * Retention for `tracked_product_metrics` (doc 05 §10).
 *
 * A plain cutoff, like the observations next door. It costs the early part of a series, which
 * is the correct trade: the audit asks "is this product moving *now*", and a rating count from
 * beyond the window answers a question nobody is asking.
 */
export async function pruneTrackedProductMetrics(appDb: AppDatabase, cutoffMs: number): Promise<void> {
  await runDialect(appDb, {
    sqlite: (db) =>
      db
        .delete(sqliteSchema.trackedProductMetrics)
        .where(lte(sqliteSchema.trackedProductMetrics.observedAt, cutoffMs)),
    postgres: (db) =>
      db
        .delete(postgresSchema.trackedProductMetrics)
        .where(lte(postgresSchema.trackedProductMetrics.observedAt, cutoffMs)),
    mysql: (db) =>
      db
        .delete(mysqlSchema.trackedProductMetrics)
        .where(lte(mysqlSchema.trackedProductMetrics.observedAt, cutoffMs)),
  });
}

// --------------------------------------------------- the grid's paged query (doc 06, R-UI-5)

/**
 * Filters for the tracked-products grid. Composed structurally into `and()`/`eq()`/`like()`
 * predicates — never concatenated into SQL (doc 09 §20), the same rule `queryListings` follows.
 *
 * Tri-state booleans: `undefined` means "any", `true`/`false` mean exactly that.
 */
export interface TrackedProductQueryOptions {
  /** Opt-in display scope. Background jobs keep explicit brand assignments only. */
  readonly linkedBrandAt?: number;
  readonly watchedBrandId?: string;
  readonly marketplaceCode?: string;
  /** Structural text search over the product's label and its marketplace ref. */
  readonly text?: string;
  readonly categoryRef?: string;
  readonly isActive?: boolean;
  /**
   * Products the brand's **search term** found but its **brand id** did not — the marketplace
   * does not attribute them to the brand, yet they carry its name. This is the brand-misuse
   * shortlist, and it is a filter rather than a separate report because the operator needs it
   * beside every other column to judge it (api-references §1.7).
   */
  readonly searchTermOnly?: boolean;
  /** Products the marketplace itself reports as never rated (`rating_count = 0`). */
  readonly unratedOnly?: boolean;
  readonly frequency?: 'normal' | 'daily' | undefined;
  /**
   * Products whose last successful look found **nobody selling** — the lost-shelf shortlist.
   *
   * `= false`, never `is null`: a product the rotation has not reached yet has no sellers *that
   * we know of*, which is not the same claim and must not appear on a list an operator acts on.
   */
  readonly noSellerOnly?: boolean;
  readonly minRatingCount?: number;
  /**
   * The İlanlar set (doc 17 §4.1): cards **linked to a brand product or marked favourite**, out
   * of a catalogue where most rows are noise — the product owner's example is a brand with 1,000
   * Trendyol cards of which about 50 really sell.
   *
   * The two halves are independent on purpose: a favourite need not be the manager's own product
   * (a competing brand's card they want in view), and a linked card is in the set whether or not
   * anyone starred it. Same predicate `SweepListedProducts` walks, so the screen lists exactly
   * the rows that lane keeps fresh.
   */
  readonly listedOnly?: boolean;
  /** Standalone favourites in the product view. Linked cards already have a row. */
  readonly unlinkedFavouritesOnly?: boolean;
  /**
   * Hides products whose last successful look found **nobody selling** (`has_sellers = false`)
   * — the list screen's default (2026-11-08 seller filters spec §2). Not-yet-looked products
   * (`null`) stay: right after a brand sweep most products are in that state.
   */
  readonly hideNoSeller?: boolean;
  /**
   * Products this seller was seen on at any successful look since `sellerSinceMs`. Seller refs
   * are unique only within a marketplace, so the marketplace is part of the identity and only
   * that marketplace's products match (spec §5.1).
   */
  readonly seller?: { readonly marketplaceCode: string; readonly sellerRef: string };
  /** At least this many distinct sellers seen since `sellerSinceMs`. */
  readonly minSellerCount?: number;
  /**
   * Start of the seller window, epoch ms — `tracked_product_sellers.last_seen_at >= this`.
   * Also the window of each row's `sellerCount`. Absent = all time.
   */
  readonly sellerSinceMs?: number;
  readonly sort?: 'label' | 'ratingCount' | 'categoryName' | 'lastSweptAt' | 'addedAt' | 'sellerCount';
  readonly sortDir?: 'asc' | 'desc';
  readonly limit: number;
  readonly offset: number;
}

/** A grid row: the product plus its distinct-seller count over the query's seller window. */
export type TrackedProductListRow = TrackedProductRow & { readonly sellerCount: number };

/**
 * Distinct sellers of the outer `tracked_products` row seen since `sinceMs`, as a correlated
 * subquery (spec §4.3, builder's call): it is evaluated only for the rows a page returns unless
 * the caller filters or sorts on it, and `(tracked_product_id, last_seen_at)` serves it on every
 * dialect. One row per product × seller, so `count(*)` is already distinct.
 *
 * Only schema identifiers and bound parameters are interpolated — no caller input reaches the
 * SQL text (doc 09 §20).
 */
function sellerCountExpr(t: TrackedSchema, sinceMs: number): SQL<number> {
  return sql<number>`(select count(*) from tracked_product_sellers tps where tps.tracked_product_id = ${t.id} and tps.last_seen_at >= ${sinceMs})`.mapWith(
    Number,
  );
}

type TrackedSchema =
  | typeof sqliteSchema.trackedProducts
  | typeof postgresSchema.trackedProducts
  | typeof mysqlSchema.trackedProducts;

/**
 * PostgreSQL reporting only. Inspect all explicitly linked siblings before applying
 * the requested filter. A conflicting label, group or competitor blocks inference.
 * Neither ownership nor marketplace-specific policy bindings are written back.
 */
export function linkedProductBrands(asOf: number, ids?: readonly string[]): SQL {
  return sql`
    SELECT link.brand_product_id, min(wb.label) label
    FROM brand_product_cards link
    JOIN tracked_products sibling ON sibling.id = link.tracked_product_id
    JOIN watched_brands wb ON wb.id = sibling.watched_brand_id
    WHERE sibling.added_at <= ${asOf}
    GROUP BY link.brand_product_id
    HAVING bool_and(wb.is_own_brand) AND count(DISTINCT (wb.group_id, wb.label)) = 1
      ${ids ? sql`AND bool_or(${inArray(sql`wb.id`, [...ids])})` : sql.empty()}`;
}

export function reportBrandWhere(t: TrackedSchema, ids: readonly string[], linkedBrandAt?: number): SQL {
  if (!ids.length) return sql`1 = 0`;
  const direct = inArray(t.watchedBrandId, [...ids]);
  if (linkedBrandAt === undefined || t !== postgresSchema.trackedProducts) return direct;
  return or(
    direct,
    and(
      isNull(t.watchedBrandId),
      lte(t.addedAt, linkedBrandAt),
      sql`${t.id} IN (
        SELECT c.tracked_product_id FROM brand_product_cards c
        JOIN (${linkedProductBrands(linkedBrandAt, ids)}) inferred
          ON inferred.brand_product_id = c.brand_product_id
      )`,
    ),
  )!;
}

type CardsSchema =
  | typeof sqliteSchema.brandProductCards
  | typeof postgresSchema.brandProductCards
  | typeof mysqlSchema.brandProductCards;

function buildTrackedWhere(
  t: TrackedSchema,
  cards: CardsSchema,
  options: TrackedProductQueryOptions,
  sellerCount: SQL<number>,
) {
  const parts = [];
  if (options.unlinkedFavouritesOnly) {
    parts.push(
      eq(t.isFavourite, true),
      sql`not exists (select 1 from ${cards} where ${cards.trackedProductId} = ${t.id})`,
    );
  }
  if (options.listedOnly) {
    // `exists`, not a join: a join would need a `distinct` to keep a product with two cards out
    // of the page twice, and `distinct` with the `count()` beside it is where that goes wrong
    // quietly. Only schema identifiers are interpolated — no caller input reaches the SQL.
    parts.push(
      or(
        sql`exists (select 1 from ${cards} where ${cards.trackedProductId} = ${t.id})`,
        eq(t.isFavourite, true),
      ),
    );
  }
  if (options.watchedBrandId !== undefined)
    parts.push(reportBrandWhere(t, [options.watchedBrandId], options.linkedBrandAt));
  if (options.marketplaceCode !== undefined) parts.push(eq(t.marketplaceCode, options.marketplaceCode));
  if (options.categoryRef !== undefined) parts.push(eq(t.categoryRef, options.categoryRef));
  if (options.isActive !== undefined) parts.push(eq(t.isActive, options.isActive));
  if (options.frequency === 'daily') parts.push(dailyCard(t));
  if (options.frequency === 'normal') parts.push(sql`${t.isActive} AND NOT ${dailyCard(t)}`);
  if (options.searchTermOnly) {
    parts.push(and(eq(t.viaSearchTerm, true), eq(t.viaBrandRef, false)));
  }
  // `= 0`, never `is null`: a product whose rating we failed to read is not a dead product, and
  // offering it for removal on the strength of our own parse failure would be wrong.
  if (options.unratedOnly) parts.push(eq(t.ratingCount, 0));
  if (options.noSellerOnly) parts.push(eq(t.hasSellers, false));
  // Spelled out rather than `is distinct from false`, which MySQL does not have.
  if (options.hideNoSeller) parts.push(or(isNull(t.hasSellers), eq(t.hasSellers, true)));
  const sinceMs = options.sellerSinceMs ?? 0;
  if (options.seller !== undefined) {
    parts.push(
      eq(t.marketplaceCode, options.seller.marketplaceCode),
      sql`exists (select 1 from tracked_product_sellers tps where tps.tracked_product_id = ${t.id} and tps.seller_ref = ${options.seller.sellerRef} and tps.last_seen_at >= ${sinceMs})`,
    );
  }
  if (options.minSellerCount !== undefined)
    parts.push(gte(sellerCount, options.minSellerCount));
  if (options.minRatingCount !== undefined) parts.push(gte(t.ratingCount, options.minRatingCount));
  const search = searchContains(options.text, t.label, t.productRef);
  if (search) parts.push(search);
  return parts.length === 0 ? undefined : and(...parts);
}

function trackedSortColumn(
  t: TrackedSchema,
  options: TrackedProductQueryOptions,
  sellerCount: SQL<number>,
): AnyColumn | SQL {
  switch (options.sort) {
    case 'sellerCount':
      return sellerCount;
    case 'ratingCount':
      return t.ratingCount;
    case 'categoryName':
      return t.categoryName;
    case 'lastSweptAt':
      return t.lastSweptAt;
    case 'addedAt':
      return t.addedAt;
    default:
      return t.label;
  }
}

/**
 * The ORDER BY for a sortable column, with nulls forced last in **both** directions.
 *
 * The three dialects disagree here and the disagreement is user-visible. PostgreSQL sorts nulls
 * **first** on `DESC` (its documented default); SQLite and MySQL sort them last. Most of the
 * sortable columns here are nullable — a product whose rating, category or sweep timestamp
 * could not be read — so "sort by most-reviewed" would have opened with a page of unreadable
 * rows on Postgres and with the actual answer on the other two. Caught by the cross-dialect
 * test, 2026-08-28.
 *
 * `col IS NULL` sorted ascending puts non-null first everywhere: Postgres yields a boolean
 * (false < true), SQLite and MySQL yield 0/1. No dialect needs a `NULLS LAST` clause, which
 * MySQL does not support anyway.
 */
function trackedOrderBy(column: AnyColumn | SQL, sortDir: 'asc' | 'desc' | undefined): SQL[] {
  const direction = sortDir === 'desc' ? desc : asc;
  return [sql`${column} is null`, direction(column)];
}

/**
 * The grid's full ORDER BY: the chosen column (nulls last), then label, then id — so ties (most
 * products share a seller count, many a rating count) come back in a stable, readable order and
 * a page boundary never shuffles a row onto two pages (2026-11-08 seller filters spec).
 */
function trackedGridOrder(t: TrackedSchema, options: TrackedProductQueryOptions, sellerCount: SQL<number>): SQL[] {
  return [...trackedOrderBy(trackedSortColumn(t, options, sellerCount), options.sortDir), asc(t.label), asc(t.id)];
}

/**
 * Whether the query filters or sorts on the seller count, so it must be known for every row and
 * not only for the page's. Then it is read as one grouped count joined in, not the correlated
 * subquery: measured on 6,866 products / 19,979 seller rows (PostgreSQL 16, 2026-11-10), sorting
 * by it took 390–550 ms correlated — the subquery ran once per row, and again for each ORDER BY
 * term — and 45–50 ms joined. A page that neither filters nor sorts on it keeps the correlated
 * form, which then runs for the page's rows only.
 */
function needsSellerCountJoin(options: TrackedProductQueryOptions): boolean {
  return options.sort === 'sellerCount' || options.minSellerCount !== undefined;
}

/** The joined count of a product with no seller in the window is NULL; it means 0. */
function joinedSellerCount(n: SQL.Aliased<number>): SQL<number> {
  return sql<number>`coalesce(${n}, 0)`.mapWith(Number);
}

/**
 * Server-paged, server-filtered, server-sorted feed for the tracked-products grid.
 *
 * Replaces a full-table read that also ran one observation query per row. That was correct for
 * the operator-curated list it was written for — a handful of products added by link — and
 * collapses the moment a brand sweep puts thousands of rows in the same table: Whiskas alone is
 * 887, Royal Canin 4,863. Only `limit` rows leave the database, and the caller enriches only
 * those.
 */
export async function queryTrackedProducts(
  appDb: AppDatabase,
  options: TrackedProductQueryOptions,
): Promise<{ rows: TrackedProductListRow[]; total: number }> {
  const { limit, offset } = options;
  const sinceMs = options.sellerSinceMs ?? 0;
  return withDialect(appDb, {
    sqlite: async (db) => {
      const t = sqliteSchema.trackedProducts;
      const s = sqliteSchema.trackedProductSellers;
      const counts = db
        .select({ productId: s.trackedProductId, n: count().as('n') })
        .from(s)
        .where(sql`${s.lastSeenAt} >= ${sinceMs}`)
        .groupBy(s.trackedProductId)
        .as('seller_counts');
      const join = needsSellerCountJoin(options);
      const sellerCount = join ? joinedSellerCount(counts.n) : sellerCountExpr(t, sinceMs);
      const where = buildTrackedWhere(t, sqliteSchema.brandProductCards, options, sellerCount);
      const rowsQuery = db.select({ ...getTableColumns(t), sellerCount }).from(t).$dynamic();
      const totalQuery = db.select({ n: count() }).from(t).$dynamic();
      if (join) {
        rowsQuery.leftJoin(counts, eq(counts.productId, t.id));
        totalQuery.leftJoin(counts, eq(counts.productId, t.id));
      }
      const [rows, totalRow] = await Promise.all([
        rowsQuery
          .where(where)
          .orderBy(...trackedGridOrder(t, options, sellerCount))
          .limit(limit)
          .offset(offset),
        totalQuery.where(where),
      ]);
      return { rows: rows as TrackedProductListRow[], total: Number(totalRow[0]?.n ?? 0) };
    },
    postgres: async (db) => {
      const t = postgresSchema.trackedProducts;
      const s = postgresSchema.trackedProductSellers;
      const counts = db
        .select({ productId: s.trackedProductId, n: count().as('n') })
        .from(s)
        .where(sql`${s.lastSeenAt} >= ${sinceMs}`)
        .groupBy(s.trackedProductId)
        .as('seller_counts');
      const join = needsSellerCountJoin(options);
      const sellerCount = join ? joinedSellerCount(counts.n) : sellerCountExpr(t, sinceMs);
      const where = buildTrackedWhere(t, postgresSchema.brandProductCards, options, sellerCount);
      const rowsQuery = db.select({ ...getTableColumns(t), sellerCount }).from(t).$dynamic();
      const totalQuery = db.select({ n: count() }).from(t).$dynamic();
      if (join) {
        rowsQuery.leftJoin(counts, eq(counts.productId, t.id));
        totalQuery.leftJoin(counts, eq(counts.productId, t.id));
      }
      const [rows, totalRow] = await Promise.all([
        rowsQuery
          .where(where)
          .orderBy(...trackedGridOrder(t, options, sellerCount))
          .limit(limit)
          .offset(offset),
        totalQuery.where(where),
      ]);
      // Keep the source ID null. The additional label is for display and CSV only.
      if (options.linkedBrandAt !== undefined) {
        const missing = rows.filter((p) => !p.watchedBrandId && !p.brandName?.trim()).map((p) => p.id);
        if (missing.length) {
          const labels = await db.execute<{ id: string; label: string }>(sql`
            SELECT c.tracked_product_id id, inferred.label FROM brand_product_cards c
            JOIN (${linkedProductBrands(options.linkedBrandAt)}) inferred
              ON inferred.brand_product_id = c.brand_product_id
            WHERE ${inArray(sql`c.tracked_product_id`,missing)}`);
          const byId = new Map(labels.rows.map((row) => [row.id, row.label]));
          for (const row of rows) row.brandName = byId.get(row.id) ?? row.brandName;
        }
      }
      return { rows: rows as TrackedProductListRow[], total: Number(totalRow[0]?.n ?? 0) };
    },
    mysql: async (db) => {
      const t = mysqlSchema.trackedProducts;
      const s = mysqlSchema.trackedProductSellers;
      const counts = db
        .select({ productId: s.trackedProductId, n: count().as('n') })
        .from(s)
        .where(sql`${s.lastSeenAt} >= ${sinceMs}`)
        .groupBy(s.trackedProductId)
        .as('seller_counts');
      const join = needsSellerCountJoin(options);
      const sellerCount = join ? joinedSellerCount(counts.n) : sellerCountExpr(t, sinceMs);
      const where = buildTrackedWhere(t, mysqlSchema.brandProductCards, options, sellerCount);
      const rowsQuery = db.select({ ...getTableColumns(t), sellerCount }).from(t).$dynamic();
      const totalQuery = db.select({ n: count() }).from(t).$dynamic();
      if (join) {
        rowsQuery.leftJoin(counts, eq(counts.productId, t.id));
        totalQuery.leftJoin(counts, eq(counts.productId, t.id));
      }
      const [rows, totalRow] = await Promise.all([
        rowsQuery
          .where(where)
          .orderBy(...trackedGridOrder(t, options, sellerCount))
          .limit(limit)
          .offset(offset),
        totalQuery.where(where),
      ]);
      return { rows: rows as TrackedProductListRow[], total: Number(totalRow[0]?.n ?? 0) };
    },
  });
}

/** SQLite's bound-parameter ceiling is the tightest of the three; stay well under it. */
const ID_CHUNK = 450; // The look query binds each id twice (SQLite's older limit is 999).

/**
 * The latest look of each product in `ids` — the same rows `latestTrackedProductObservations`
 * returns per id, read in one query per chunk instead of one per row (2026-11-08 seller filters
 * spec §6: a 200-row page made 400 queries). Products never looked at are absent from the map.
 *
 * "Latest" is one grouped `max(observed_at)` over the chunk, matched back as a row value. It was
 * a correlated `max` per observation row, which PostgreSQL re-ran for every one of a page's
 * ~12,000 observations: 830 ms of a 1.2 s request on the 2026-11-08 install. The grouped form
 * is one index pass and ran in under 50 ms on the same data.
 */
/**
 * `(product, observed_at) in (select product, max(observed_at) … group by product)` for `ids`.
 * Row-value `in` is supported by all three dialects (SQLite 3.15+, PostgreSQL, MySQL 8).
 */
function latestLookClause(productCol: AnyColumn, observedCol: AnyColumn, ids: readonly string[]): SQL {
  const list = sql.join(ids.map((id) => sql`${id}`), sql`, `);
  // Every failure writes a row. If the scrape clock advanced *past* it with a known
  // offers hash, an unchanged success was deduplicated. Reuse the real snapshot,
  // including noOffers, without manufacturing price history or hiding a fresh error.
  return sql`(${productCol}, ${observedCol}) in (
    select o2.tracked_product_id,
      coalesce(max(case
        when o2.status in ('fetchFailed', 'parseFailed')
          and p2.last_offers_hash is not null and p2.last_scraped_at > o2.observed_at
        then null else o2.observed_at end), max(o2.observed_at))
    from tracked_product_observations o2
    inner join tracked_products p2 on p2.id = o2.tracked_product_id
    where o2.tracked_product_id in (${list})
    group by o2.tracked_product_id
  )`;
}

export async function latestTrackedProductObservationsFor(
  appDb: AppDatabase,
  ids: readonly string[],
): Promise<Map<string, TrackedProductObservationRow[]>> {
  const result = new Map<string, TrackedProductObservationRow[]>();
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += ID_CHUNK) {
    const chunk = unique.slice(i, i + ID_CHUNK);
    const rows = (await withDialect(appDb, {
      sqlite: (db) => {
        const o = sqliteSchema.trackedProductObservations;
        return db
          .select()
          .from(o)
          .where(
            and(
              inArray(o.trackedProductId, chunk),
              latestLookClause(o.trackedProductId, o.observedAt, chunk),
            ),
          )
          .orderBy(asc(o.trackedProductId), asc(o.rank));
      },
      postgres: (db) => {
        const o = postgresSchema.trackedProductObservations;
        return db
          .select()
          .from(o)
          .where(
            and(
              inArray(o.trackedProductId, chunk),
              latestLookClause(o.trackedProductId, o.observedAt, chunk),
            ),
          )
          .orderBy(asc(o.trackedProductId), asc(o.rank));
      },
      mysql: (db) => {
        const o = mysqlSchema.trackedProductObservations;
        return db
          .select()
          .from(o)
          .where(
            and(
              inArray(o.trackedProductId, chunk),
              latestLookClause(o.trackedProductId, o.observedAt, chunk),
            ),
          )
          .orderBy(asc(o.trackedProductId), asc(o.rank));
      },
    })) as TrackedProductObservationRow[];
    for (const row of rows) {
      const list = result.get(row.trackedProductId);
      if (list) list.push(row);
      else result.set(row.trackedProductId, [row]);
    }
  }
  return result;
}

/** One entry of the list screen's seller dropdown (spec §4.5). */
export interface TrackedProductSellerOption {
  readonly marketplaceCode: string;
  readonly sellerRef: string;
  /** From `competitor_sellers`; `null` when that table has never seen the seller. */
  readonly sellerName: string | null;
  /** Products this seller was seen on since `sinceMs`, within the scope. */
  readonly productCount: number;
}

/**
 * The sellers seen on tracked products since `sinceMs`, most products first — the seller
 * dropdown's source (spec §4.5). Scoped by marketplace and/or watched brand when given. Names
 * come from `competitor_sellers` by (marketplace, seller_ref), never from display text.
 */
export async function trackedProductSellerOptions(
  appDb: AppDatabase,
  options: {
    readonly sinceMs: number;
    readonly marketplaceCode?: string;
    readonly watchedBrandId?: string;
    readonly linkedBrandAt?: number;
  },
): Promise<TrackedProductSellerOption[]> {
  const rows = (await withDialect(appDb, {
    sqlite: (db) => {
      const s = sqliteSchema.trackedProductSellers;
      const t = sqliteSchema.trackedProducts;
      const cs = sqliteSchema.competitorSellers;
      const n = count();
      return db
        .select({
          marketplaceCode: t.marketplaceCode,
          sellerRef: s.sellerRef,
          sellerName: cs.sellerName,
          productCount: n,
        })
        .from(s)
        .innerJoin(t, eq(t.id, s.trackedProductId))
        .leftJoin(cs, and(eq(cs.marketplaceCode, t.marketplaceCode), eq(cs.sellerRef, s.sellerRef)))
        .where(sellerOptionsWhere(s, t, options))
        .groupBy(t.marketplaceCode, s.sellerRef, cs.sellerName)
        .orderBy(desc(n), asc(s.sellerRef), asc(t.marketplaceCode));
    },
    postgres: (db) => {
      const s = postgresSchema.trackedProductSellers;
      const t = postgresSchema.trackedProducts;
      const cs = postgresSchema.competitorSellers;
      const n = count();
      return db
        .select({
          marketplaceCode: t.marketplaceCode,
          sellerRef: s.sellerRef,
          sellerName: cs.sellerName,
          productCount: n,
        })
        .from(s)
        .innerJoin(t, eq(t.id, s.trackedProductId))
        .leftJoin(cs, and(eq(cs.marketplaceCode, t.marketplaceCode), eq(cs.sellerRef, s.sellerRef)))
        .where(sellerOptionsWhere(s, t, options))
        .groupBy(t.marketplaceCode, s.sellerRef, cs.sellerName)
        .orderBy(desc(n), asc(s.sellerRef), asc(t.marketplaceCode));
    },
    mysql: (db) => {
      const s = mysqlSchema.trackedProductSellers;
      const t = mysqlSchema.trackedProducts;
      const cs = mysqlSchema.competitorSellers;
      const n = count();
      return db
        .select({
          marketplaceCode: t.marketplaceCode,
          sellerRef: s.sellerRef,
          sellerName: cs.sellerName,
          productCount: n,
        })
        .from(s)
        .innerJoin(t, eq(t.id, s.trackedProductId))
        .leftJoin(cs, and(eq(cs.marketplaceCode, t.marketplaceCode), eq(cs.sellerRef, s.sellerRef)))
        .where(sellerOptionsWhere(s, t, options))
        .groupBy(t.marketplaceCode, s.sellerRef, cs.sellerName)
        .orderBy(desc(n), asc(s.sellerRef), asc(t.marketplaceCode));
    },
  })) as {
    marketplaceCode: string;
    sellerRef: string;
    sellerName: string | null;
    productCount: number | string;
  }[];
  return rows.map((row) => ({ ...row, productCount: Number(row.productCount) }));
}

type SellersSchema =
  | typeof sqliteSchema.trackedProductSellers
  | typeof postgresSchema.trackedProductSellers
  | typeof mysqlSchema.trackedProductSellers;

function sellerOptionsWhere(
  s: SellersSchema,
  t: TrackedSchema,
  options: {
    readonly sinceMs: number;
    readonly marketplaceCode?: string;
    readonly watchedBrandId?: string;
    readonly linkedBrandAt?: number;
  },
) {
  const parts = [gte(s.lastSeenAt, options.sinceMs)];
  if (options.marketplaceCode !== undefined) parts.push(eq(t.marketplaceCode, options.marketplaceCode));
  if (options.watchedBrandId !== undefined)
    parts.push(reportBrandWhere(t, [options.watchedBrandId], options.linkedBrandAt));
  return and(...parts);
}

/** Distinct categories present among tracked products, for the grid's category filter. */
export async function trackedProductCategories(
  appDb: AppDatabase,
  watchedBrandId?: string,
  linkedBrandAt?: number,
): Promise<{ ref: string; name: string; productCount: number }[]> {
  const rows = (await withDialect(appDb, {
    sqlite: (db) =>
      db
        .select({
          ref: sqliteSchema.trackedProducts.categoryRef,
          name: sqliteSchema.trackedProducts.categoryName,
          n: count(),
        })
        .from(sqliteSchema.trackedProducts)
        .where(
          watchedBrandId === undefined
            ? undefined
            : eq(sqliteSchema.trackedProducts.watchedBrandId, watchedBrandId),
        )
        .groupBy(sqliteSchema.trackedProducts.categoryRef, sqliteSchema.trackedProducts.categoryName),
    postgres: (db) =>
      db
        .select({
          ref: postgresSchema.trackedProducts.categoryRef,
          name: postgresSchema.trackedProducts.categoryName,
          n: count(),
        })
        .from(postgresSchema.trackedProducts)
        .where(
          watchedBrandId === undefined
            ? undefined
            : reportBrandWhere(postgresSchema.trackedProducts, [watchedBrandId], linkedBrandAt),
        )
        .groupBy(postgresSchema.trackedProducts.categoryRef, postgresSchema.trackedProducts.categoryName),
    mysql: (db) =>
      db
        .select({
          ref: mysqlSchema.trackedProducts.categoryRef,
          name: mysqlSchema.trackedProducts.categoryName,
          n: count(),
        })
        .from(mysqlSchema.trackedProducts)
        .where(
          watchedBrandId === undefined
            ? undefined
            : eq(mysqlSchema.trackedProducts.watchedBrandId, watchedBrandId),
        )
        .groupBy(mysqlSchema.trackedProducts.categoryRef, mysqlSchema.trackedProducts.categoryName),
  })) as { ref: string | null; name: string | null; n: number }[];

  return rows
    .filter((row): row is { ref: string; name: string | null; n: number } => row.ref !== null)
    .map((row) => ({ ref: row.ref, name: row.name ?? row.ref, productCount: Number(row.n) }))
    .sort((a, b) => b.productCount - a.productCount);
}

/**
 * Switches a set of products on or off, in bulk.
 *
 * Deactivation, not deletion, is what the dead-product suggestion applies. The row and its
 * history stay; the sweep stops re-including it in what it watches. That keeps the operator's
 * decision reversible, which matters because the evidence behind it — "the marketplace has
 * never recorded a rating" — is a proxy, not a fact about sales.
 */
export async function setTrackedProductsActive(
  appDb: AppDatabase,
  ids: readonly string[],
  isActive: boolean,
): Promise<void> {
  for (let start = 0; start < ids.length; start += LOOKUP_CHUNK) {
    const chunk = ids.slice(start, start + LOOKUP_CHUNK);
    if (chunk.length === 0) continue;
    await runDialect(appDb, {
      sqlite: (db) =>
        db
          .update(sqliteSchema.trackedProducts)
          .set({ isActive })
          .where(inArray(sqliteSchema.trackedProducts.id, chunk)),
      postgres: (db) =>
        db
          .update(postgresSchema.trackedProducts)
          .set({ isActive })
          .where(inArray(postgresSchema.trackedProducts.id, chunk)),
      mysql: (db) =>
        db
          .update(mysqlSchema.trackedProducts)
          .set({ isActive })
          .where(inArray(mysqlSchema.trackedProducts.id, chunk)),
    });
  }
}

// ------------------------------------------------ reference prices (the brand's own list price)

/**
 * How much of a brand's tracked catalogue carries a PSF — the coverage figure the screens report
 * beside any finding derived from one.
 *
 * It exists for the same reason the cross-marketplace screen leads with coverage: "no products
 * are below the list price" reads as good news and means nothing at all when only 12 of 887
 * products have a list price to be below.
 *
 * Since doc 17 §2.5 a card has a PSF exactly when it is **linked to a brand product**, so
 * `withPrice` counts linked cards; the old per-card column is no longer read.
 */
export async function referencePriceCoverage(
  appDb: AppDatabase,
  watchedBrandId?: string,
): Promise<{ readonly withPrice: number; readonly total: number }> {
  return withDialect(appDb, {
    sqlite: async (db) => {
      const t = sqliteSchema.trackedProducts;
      const c = sqliteSchema.brandProductCards;
      const where = watchedBrandId ? eq(t.watchedBrandId, watchedBrandId) : undefined;
      const [totalRow, withRow] = await Promise.all([
        db.select({ n: count() }).from(t).where(where),
        db.select({ n: count() }).from(t).innerJoin(c, eq(c.trackedProductId, t.id)).where(where),
      ]);
      return { withPrice: Number(withRow[0]?.n ?? 0), total: Number(totalRow[0]?.n ?? 0) };
    },
    postgres: async (db) => {
      const t = postgresSchema.trackedProducts;
      const c = postgresSchema.brandProductCards;
      const where = watchedBrandId ? eq(t.watchedBrandId, watchedBrandId) : undefined;
      const [totalRow, withRow] = await Promise.all([
        db.select({ n: count() }).from(t).where(where),
        db.select({ n: count() }).from(t).innerJoin(c, eq(c.trackedProductId, t.id)).where(where),
      ]);
      return { withPrice: Number(withRow[0]?.n ?? 0), total: Number(totalRow[0]?.n ?? 0) };
    },
    mysql: async (db) => {
      const t = mysqlSchema.trackedProducts;
      const c = mysqlSchema.brandProductCards;
      const where = watchedBrandId ? eq(t.watchedBrandId, watchedBrandId) : undefined;
      const [totalRow, withRow] = await Promise.all([
        db.select({ n: count() }).from(t).where(where),
        db.select({ n: count() }).from(t).innerJoin(c, eq(c.trackedProductId, t.id)).where(where),
      ]);
      return { withPrice: Number(withRow[0]?.n ?? 0), total: Number(totalRow[0]?.n ?? 0) };
    },
  });
}

/**
 * Marks or unmarks a card as a favourite (doc 17 §4.1). `favourited_at` is when it was last
 * marked, and is cleared with the mark.
 */
export async function setTrackedProductFavourite(
  appDb: AppDatabase,
  id: string,
  isFavourite: boolean,
  atMs: number,
): Promise<void> {
  const set = { isFavourite, favouritedAt: isFavourite ? atMs : null };
  await runDialect(appDb, {
    sqlite: (db) =>
      db.update(sqliteSchema.trackedProducts).set(set).where(eq(sqliteSchema.trackedProducts.id, id)),
    postgres: (db) =>
      db.update(postgresSchema.trackedProducts).set(set).where(eq(postgresSchema.trackedProducts.id, id)),
    mysql: (db) =>
      db.update(mysqlSchema.trackedProducts).set(set).where(eq(mysqlSchema.trackedProducts.id, id)),
  });
}

/**
 * Refreshes the rating a *product page* stated, from the deep scrape (2026-09-03).
 *
 * A second writer for `rating_count` / `rating_average`, and deliberately so — but only for
 * these two columns, which are **the marketplace's own statement about the product** rather than
 * anything an operator owns. `upsertSweptProducts` writes them once a day from the catalogue
 * card; the per-product scrape reads the same number off the same marketplace far more often,
 * and was discarding it. The two agree by construction because they are the same fact from the
 * same source; where they disagree, the fresher reading is the right one.
 *
 * Contrast `label`, `is_active` and the reference price, which no scrape may touch: those are an
 * operator's, and a nightly job overwriting them is the failure this distinction exists to name.
 *
 * `null` is never written. An unreadable rating is our failure, not an event in the product's
 * life, and storing it would erase a known count with an unknown one — the same rule
 * `recordTrackedProductMetrics` follows when it refuses to write a null sample.
 */
export async function setTrackedProductRating(
  appDb: AppDatabase,
  id: string,
  ratingCount: number | null,
  ratingAverage: number | null,
): Promise<void> {
  if (ratingCount === null && ratingAverage === null) return;
  const set = {
    ...(ratingCount === null ? {} : { ratingCount }),
    ...(ratingAverage === null ? {} : { ratingAverage }),
  };
  await runDialect(appDb, {
    sqlite: (db) =>
      db.update(sqliteSchema.trackedProducts).set(set).where(eq(sqliteSchema.trackedProducts.id, id)),
    postgres: (db) =>
      db.update(postgresSchema.trackedProducts).set(set).where(eq(postgresSchema.trackedProducts.id, id)),
    mysql: (db) =>
      db.update(mysqlSchema.trackedProducts).set(set).where(eq(mysqlSchema.trackedProducts.id, id)),
  });
}

/**
 * The products of one brand a whole-brand seller scrape has **not yet reached in this run** —
 * the resumable cursor `ScrapeBrandSellers` walks (doc 07 §7.3).
 *
 * `notScrapedSinceMs` is the run's own start, not a freshness policy: `recordTrackedProductLook`
 * advances `last_scraped_at` on every look, success **or** failure, so a product this run has
 * already touched drops out of the next page by construction. That is what makes the job a
 * loop that terminates rather than one that re-reads the same page for ever, and what makes a
 * retry after a worker restart resume where it stopped instead of starting the brand again.
 *
 * `is_active` is honoured here, unlike `RescanTrackedProducts`' named-id path: this is the
 * catalogue walking itself, and a product an operator paused is one the catalogue should skip.
 *
 * Ordered never-looked first, then oldest look first — the same rotation ordering
 * `scrapeTrackedProducts` uses — so an interrupted run resumes at the front of what is left.
 */
export interface BrandProductsToScrapeQuery {
  readonly marketplaceCode: string;
  readonly watchedBrandId: string;
  readonly notScrapedSinceMs: number;
  readonly limit: number;
}

export const DAILY_INTERVAL_MS = 86_400_000;

export function scanCadence(p: TrackedProductRow, linked: boolean) {
  const daily = p.isActive && !p.isFavourite && !linked && p.ratingCount === 0 && p.currentSellerCount === 1;
  return {
    frequency: !p.isActive ? 'paused' : daily ? 'daily' : 'normal',
    nextEligibleAt: daily && p.lastScrapedAt != null ? p.lastScrapedAt + DAILY_INTERVAL_MS : null,
  } as const;
}

// This predicate is shared by paging, pass planning, brand walks and the final claim.
function dailyCard(t: TrackedSchema) {
  return sql`(${t.isActive} AND coalesce(${t.ratingCount}, -1)=0
    AND coalesce(${t.currentSellerCount}, -1)=1 AND NOT ${t.isFavourite}
    AND NOT EXISTS (SELECT 1 FROM brand_product_cards daily_link
                    WHERE daily_link.tracked_product_id=tracked_products.id))`;
}

function eligible(t: TrackedSchema, at: number) {
  return sql`(NOT ${dailyCard(t)} OR ((${t.lastScrapedAt} IS NULL OR ${t.lastScrapedAt} <= ${at - DAILY_INTERVAL_MS})
    AND (${t.dailyClaimUntil} IS NULL OR ${t.dailyClaimUntil} <= ${at})))`;
}

// PostgreSQL workers can race a brand walk with a catalogue pass. A short lease
// covers the request itself and expires even if the process stops mid-fetch.
export async function claimDailyCard(db: AppDatabase, id: string, at: number) {
  const where = (t: TrackedSchema) => and(eq(t.id, id), dailyCard(t), eligible(t, at));
  const update = { dailyClaimUntil: at + 10 * 60_000 };
  switch (db.dialect) {
    case 'postgres': {
      const t = postgresSchema.trackedProducts;
      return (await db.db.update(t).set(update).where(where(t)).returning({ id: t.id })).length > 0;
    }
    case 'sqlite': {
      const t = sqliteSchema.trackedProducts;
      return (await db.db.update(t).set(update).where(where(t)).returning({ id: t.id })).length > 0;
    }
    case 'mysql': {
      const t = mysqlSchema.trackedProducts;
      return (await db.db.update(t).set(update).where(where(t)))[0].affectedRows > 0;
    }
  }
}

export async function cadenceCounts(db: AppDatabase, market: string, at: number) {
  const fields = (t: TrackedSchema) => ({
    normal: sql<number>`count(case when not ${dailyCard(t)} then 1 end)`.mapWith(Number),
    daily: sql<number>`count(case when ${dailyCard(t)} then 1 end)`.mapWith(Number),
    waiting: sql<number>`count(case when not ${eligible(t, at)} then 1 end)`.mapWith(Number),
  });
  const where = (t: TrackedSchema) => and(eq(t.marketplaceCode, market), eq(t.isActive, true));
  const rows = await withDialect(db, {
    sqlite: (d) => {
      const t = sqliteSchema.trackedProducts;
      return d.select(fields(t)).from(t).where(where(t));
    },
    postgres: (d) => {
      const t = postgresSchema.trackedProducts;
      return d.select(fields(t)).from(t).where(where(t));
    },
    mysql: (d) => {
      const t = mysqlSchema.trackedProducts;
      return d.select(fields(t)).from(t).where(where(t));
    },
  });
  return rows[0] ?? { normal: 0, daily: 0, waiting: 0 };
}

function brandToScrapeWhere(t: TrackedSchema, query: BrandProductsToScrapeQuery) {
  return and(
    eq(t.marketplaceCode, query.marketplaceCode),
    eq(t.watchedBrandId, query.watchedBrandId),
    eq(t.isActive, true),
    eligible(t, query.notScrapedSinceMs),
    or(isNull(t.lastScrapedAt), lt(t.lastScrapedAt, query.notScrapedSinceMs)),
  );
}

export async function listBrandProductsToScrape(
  appDb: AppDatabase,
  query: BrandProductsToScrapeQuery,
): Promise<TrackedProductRow[]> {
  return withDialect(appDb, {
    sqlite: (db) =>
      db
        .select()
        .from(sqliteSchema.trackedProducts)
        .where(brandToScrapeWhere(sqliteSchema.trackedProducts, query))
        .orderBy(
          desc(sql`${sqliteSchema.trackedProducts.lastScrapedAt} is null`),
          asc(sqliteSchema.trackedProducts.lastScrapedAt),
        )
        .limit(query.limit),
    postgres: (db) =>
      db
        .select()
        .from(postgresSchema.trackedProducts)
        .where(brandToScrapeWhere(postgresSchema.trackedProducts, query))
        .orderBy(
          desc(sql`${postgresSchema.trackedProducts.lastScrapedAt} is null`),
          asc(postgresSchema.trackedProducts.lastScrapedAt),
        )
        .limit(query.limit),
    mysql: (db) =>
      db
        .select()
        .from(mysqlSchema.trackedProducts)
        .where(brandToScrapeWhere(mysqlSchema.trackedProducts, query))
        .orderBy(
          desc(sql`${mysqlSchema.trackedProducts.lastScrapedAt} is null`),
          asc(mysqlSchema.trackedProducts.lastScrapedAt),
        )
        .limit(query.limit),
  }) as Promise<TrackedProductRow[]>;
}

/**
 * How many products the query above still has to reach. Read once at the start of a run so the
 * Jobs screen's progress bar has a total, and never re-read: a total that shrank as the run
 * consumed it would make the bar run backwards.
 */
export async function countBrandProductsToScrape(
  appDb: AppDatabase,
  query: Omit<BrandProductsToScrapeQuery, 'limit'>,
): Promise<number> {
  const full = { ...query, limit: 0 };
  return withDialect(appDb, {
    sqlite: async (db) =>
      Number(
        (
          await db
            .select({ n: count() })
            .from(sqliteSchema.trackedProducts)
            .where(brandToScrapeWhere(sqliteSchema.trackedProducts, full))
        )[0]?.n ?? 0,
      ),
    postgres: async (db) =>
      Number(
        (
          await db
            .select({ n: count() })
            .from(postgresSchema.trackedProducts)
            .where(brandToScrapeWhere(postgresSchema.trackedProducts, full))
        )[0]?.n ?? 0,
      ),
    mysql: async (db) =>
      Number(
        (
          await db
            .select({ n: count() })
            .from(mysqlSchema.trackedProducts)
            .where(brandToScrapeWhere(mysqlSchema.trackedProducts, full))
        )[0]?.n ?? 0,
      ),
  });
}

/**
 * The products of one **marketplace** a sweep pass has not yet reached — the brand-less sibling
 * of `listBrandProductsToScrape`, and the candidate query `SweepTrackedProducts` walks
 * (doc 07 §7.4).
 *
 * Everything the brand version's comment says about the cursor applies unchanged: `last_scraped_at`
 * advances on every look, success or failure, so the remaining set shrinks by exactly the work
 * done and a restart resumes rather than restarting. The difference is only the scope — a whole
 * marketplace rather than one brand — and one consequence of it: a rescan or a whole-brand scrape
 * that reads a product mid-pass takes it out of this pass's remainder, which is correct. It has
 * been looked at.
 *
 * **Ordering is deliberately left to the caller.** The pass orders its candidates by
 * `byRotationPriority` (packages/jobs), which weighs fields — a reference price, whether anyone
 * was selling — that mean nothing to this table and everything to the job. Ordering here by
 * `last_scraped_at` as well would be a second, disagreeing policy; the `limit` is applied to
 * whatever this returns, so the two would quietly fight over which products a chunk contains.
 * The query is therefore unordered and unlimited, and the caller sorts and slices.
 */
export interface ProductsToScrapeQuery {
  readonly marketplaceCode: string;
  readonly notScrapedSinceMs: number;
  /**
   * `SweepListedProducts`' candidate set (doc 17 §4.1, §4.2): linked to a brand product **or**
   * marked favourite. Left undefined (or false), every active product of the marketplace is a
   * candidate — `SweepTrackedProducts`' whole-catalogue set.
   */
  readonly onlyListed?: boolean;
}

function toScrapeWhere(t: TrackedSchema, c: { readonly id: AnyColumn }, query: ProductsToScrapeQuery) {
  return and(
    eq(t.marketplaceCode, query.marketplaceCode),
    eq(t.isActive, true),
    eligible(t, query.notScrapedSinceMs),
    or(isNull(t.lastScrapedAt), lt(t.lastScrapedAt, query.notScrapedSinceMs)),
    query.onlyListed ? or(isNotNull(c.id), eq(t.isFavourite, true)) : undefined,
  );
}

export async function listProductsToScrape(
  appDb: AppDatabase,
  query: ProductsToScrapeQuery,
): Promise<TrackedProductRow[]> {
  // `isLinked` rides along for the rotation weight (doc 17 §2.5). A left join rather than a
  // second query: the rotation runs over every outstanding product at once.
  const rows = (await withDialect(appDb, {
    sqlite: (db) => {
      const t = sqliteSchema.trackedProducts;
      const c = sqliteSchema.brandProductCards;
      return db
        .select({ product: t, linkId: c.id })
        .from(t)
        .leftJoin(c, eq(c.trackedProductId, t.id))
        .where(toScrapeWhere(t, c, query));
    },
    postgres: (db) => {
      const t = postgresSchema.trackedProducts;
      const c = postgresSchema.brandProductCards;
      return db
        .select({ product: t, linkId: c.id })
        .from(t)
        .leftJoin(c, eq(c.trackedProductId, t.id))
        .where(toScrapeWhere(t, c, query));
    },
    mysql: (db) => {
      const t = mysqlSchema.trackedProducts;
      const c = mysqlSchema.brandProductCards;
      return db
        .select({ product: t, linkId: c.id })
        .from(t)
        .leftJoin(c, eq(c.trackedProductId, t.id))
        .where(toScrapeWhere(t, c, query));
    },
  })) as { product: TrackedProductRow; linkId: string | null }[];
  return rows.map(({ product, linkId }) => ({ ...product, isLinked: linkId !== null }));
}

/**
 * How many active products this marketplace has at all — a pass's plan.
 *
 * Counted with no cursor on purpose: a pass opens by declaring how much work the whole catalogue
 * is, and `plannedCount` is compared against `doneCount` for the rest of the pass. Counting
 * only what is *outstanding* would make a pass resumed after a restart report a plan smaller
 * than the work it had already done.
 */
export async function countActiveTrackedProducts(
  appDb: AppDatabase,
  marketplaceCode: string,
  at?: number,
): Promise<number> {
  const where = (t: TrackedSchema) =>
    and(
      eq(t.marketplaceCode, marketplaceCode),
      eq(t.isActive, true),
      at == null ? undefined : eligible(t, at),
    );
  return withDialect(appDb, {
    sqlite: async (db) =>
      Number(
        (
          await db
            .select({ n: count() })
            .from(sqliteSchema.trackedProducts)
            .where(where(sqliteSchema.trackedProducts))
        )[0]?.n ?? 0,
      ),
    postgres: async (db) =>
      Number(
        (
          await db
            .select({ n: count() })
            .from(postgresSchema.trackedProducts)
            .where(where(postgresSchema.trackedProducts))
        )[0]?.n ?? 0,
      ),
    mysql: async (db) =>
      Number(
        (
          await db
            .select({ n: count() })
            .from(mysqlSchema.trackedProducts)
            .where(where(mysqlSchema.trackedProducts))
        )[0]?.n ?? 0,
      ),
  });
}

/**
 * How many active products are in `SweepListedProducts`' candidate set — linked to a brand
 * product or marked favourite (doc 17 §4.1) — a listings pass's plan. The distinct-card join
 * mirrors `listProductsToScrape`'s `onlyListed` filter.
 */
export async function countListedTrackedProducts(
  appDb: AppDatabase,
  marketplaceCode: string,
): Promise<number> {
  const rows = (await withDialect(appDb, {
    sqlite: (db) => {
      const t = sqliteSchema.trackedProducts;
      const c = sqliteSchema.brandProductCards;
      return db
        .select({ n: count() })
        .from(t)
        .leftJoin(c, eq(c.trackedProductId, t.id))
        .where(
          and(
            eq(t.marketplaceCode, marketplaceCode),
            eq(t.isActive, true),
            or(isNotNull(c.id), eq(t.isFavourite, true)),
          ),
        );
    },
    postgres: (db) => {
      const t = postgresSchema.trackedProducts;
      const c = postgresSchema.brandProductCards;
      return db
        .select({ n: count() })
        .from(t)
        .leftJoin(c, eq(c.trackedProductId, t.id))
        .where(
          and(
            eq(t.marketplaceCode, marketplaceCode),
            eq(t.isActive, true),
            or(isNotNull(c.id), eq(t.isFavourite, true)),
          ),
        );
    },
    mysql: (db) => {
      const t = mysqlSchema.trackedProducts;
      const c = mysqlSchema.brandProductCards;
      return db
        .select({ n: count() })
        .from(t)
        .leftJoin(c, eq(c.trackedProductId, t.id))
        .where(
          and(
            eq(t.marketplaceCode, marketplaceCode),
            eq(t.isActive, true),
            or(isNotNull(c.id), eq(t.isFavourite, true)),
          ),
        );
    },
  })) as { n: number }[];
  return Number(rows[0]?.n ?? 0);
}

// ---------------------------------------------------------------------------
// Sweep passes (doc 07 §7.4, §7.5)
// ---------------------------------------------------------------------------

/** `all` (`SweepTrackedProducts`) or `listed` (`SweepListedProducts`) — doc 17 §4.2. */
export type ScrapePassScope = 'all' | 'listed';

export interface TrackedScrapePassRow {
  readonly id: string;
  readonly marketplaceCode: string;
  readonly scope: ScrapePassScope;
  readonly passNo: number;
  readonly startedAt: number;
  readonly finishedAt: number | null;
  readonly plannedCount: number;
  readonly doneCount: number;
  readonly okCount: number;
  readonly failedCount: number;
  readonly changedCount: number;
}

/**
 * The marketplace's newest pass **of this scope**, open or finished — what the screens read and
 * what the job checks before opening a new one. The two scopes number their passes independently
 * (doc 17 §4.2), so this never returns the other lane's row.
 */
export async function latestTrackedScrapePass(
  appDb: AppDatabase,
  marketplaceCode: string,
  scope: ScrapePassScope = 'all',
): Promise<TrackedScrapePassRow | undefined> {
  const rows = (await withDialect(appDb, {
    sqlite: (db) =>
      db
        .select()
        .from(sqliteSchema.trackedScrapePasses)
        .where(
          and(
            eq(sqliteSchema.trackedScrapePasses.marketplaceCode, marketplaceCode),
            eq(sqliteSchema.trackedScrapePasses.scope, scope),
          ),
        )
        .orderBy(desc(sqliteSchema.trackedScrapePasses.passNo))
        .limit(1),
    postgres: (db) =>
      db
        .select()
        .from(postgresSchema.trackedScrapePasses)
        .where(
          and(
            eq(postgresSchema.trackedScrapePasses.marketplaceCode, marketplaceCode),
            eq(postgresSchema.trackedScrapePasses.scope, scope),
          ),
        )
        .orderBy(desc(postgresSchema.trackedScrapePasses.passNo))
        .limit(1),
    mysql: (db) =>
      db
        .select()
        .from(mysqlSchema.trackedScrapePasses)
        .where(
          and(
            eq(mysqlSchema.trackedScrapePasses.marketplaceCode, marketplaceCode),
            eq(mysqlSchema.trackedScrapePasses.scope, scope),
          ),
        )
        .orderBy(desc(mysqlSchema.trackedScrapePasses.passNo))
        .limit(1),
  })) as TrackedScrapePassRow[];
  return rows[0];
}

/**
 * The finished passes of one scope, newest first — the pass history a screen shows ("önceki tur
 * 5s 42dk").
 */
export async function listTrackedScrapePasses(
  appDb: AppDatabase,
  marketplaceCode: string,
  limit: number,
  scope: ScrapePassScope = 'all',
): Promise<TrackedScrapePassRow[]> {
  return withDialect(appDb, {
    sqlite: (db) =>
      db
        .select()
        .from(sqliteSchema.trackedScrapePasses)
        .where(
          and(
            eq(sqliteSchema.trackedScrapePasses.marketplaceCode, marketplaceCode),
            eq(sqliteSchema.trackedScrapePasses.scope, scope),
          ),
        )
        .orderBy(desc(sqliteSchema.trackedScrapePasses.passNo))
        .limit(limit),
    postgres: (db) =>
      db
        .select()
        .from(postgresSchema.trackedScrapePasses)
        .where(
          and(
            eq(postgresSchema.trackedScrapePasses.marketplaceCode, marketplaceCode),
            eq(postgresSchema.trackedScrapePasses.scope, scope),
          ),
        )
        .orderBy(desc(postgresSchema.trackedScrapePasses.passNo))
        .limit(limit),
    mysql: (db) =>
      db
        .select()
        .from(mysqlSchema.trackedScrapePasses)
        .where(
          and(
            eq(mysqlSchema.trackedScrapePasses.marketplaceCode, marketplaceCode),
            eq(mysqlSchema.trackedScrapePasses.scope, scope),
          ),
        )
        .orderBy(desc(mysqlSchema.trackedScrapePasses.passNo))
        .limit(limit),
  }) as Promise<TrackedScrapePassRow[]>;
}

export async function insertTrackedScrapePass(appDb: AppDatabase, row: TrackedScrapePassRow): Promise<void> {
  await runDialect(appDb, {
    sqlite: (db) => db.insert(sqliteSchema.trackedScrapePasses).values(row),
    postgres: (db) => db.insert(postgresSchema.trackedScrapePasses).values(row),
    mysql: (db) => db.insert(mysqlSchema.trackedScrapePasses).values(row),
  });
}

export interface TrackedScrapePassProgress {
  readonly done: number;
  readonly ok: number;
  readonly failed: number;
  readonly changed: number;
}

/**
 * Adds a chunk's work to an open pass.
 *
 * Increments rather than assignments, so a pass's counters survive the job restarting mid-pass:
 * the run that resumes knows what it did, not what every earlier run did, and the row is the only
 * place the total is kept.
 */
export async function addTrackedScrapePassProgress(
  appDb: AppDatabase,
  passId: string,
  progress: TrackedScrapePassProgress,
): Promise<void> {
  const set = (t: typeof sqliteSchema.trackedScrapePasses) => ({
    doneCount: sql`${t.doneCount} + ${progress.done}`,
    okCount: sql`${t.okCount} + ${progress.ok}`,
    failedCount: sql`${t.failedCount} + ${progress.failed}`,
    changedCount: sql`${t.changedCount} + ${progress.changed}`,
  });
  await runDialect(appDb, {
    sqlite: (db) =>
      db
        .update(sqliteSchema.trackedScrapePasses)
        .set(set(sqliteSchema.trackedScrapePasses))
        .where(eq(sqliteSchema.trackedScrapePasses.id, passId)),
    postgres: (db) =>
      db
        .update(postgresSchema.trackedScrapePasses)
        .set(set(postgresSchema.trackedScrapePasses as never))
        .where(eq(postgresSchema.trackedScrapePasses.id, passId)),
    mysql: (db) =>
      db
        .update(mysqlSchema.trackedScrapePasses)
        .set(set(mysqlSchema.trackedScrapePasses as never))
        .where(eq(mysqlSchema.trackedScrapePasses.id, passId)),
  });
}

/** Closes a pass. `finishedAt` is what makes a pass a completed lap rather than an open one. */
export async function finishTrackedScrapePass(
  appDb: AppDatabase,
  passId: string,
  finishedAtMs: number,
): Promise<void> {
  await runDialect(appDb, {
    sqlite: (db) =>
      db
        .update(sqliteSchema.trackedScrapePasses)
        .set({ finishedAt: finishedAtMs })
        .where(eq(sqliteSchema.trackedScrapePasses.id, passId)),
    postgres: (db) =>
      db
        .update(postgresSchema.trackedScrapePasses)
        .set({ finishedAt: finishedAtMs })
        .where(eq(postgresSchema.trackedScrapePasses.id, passId)),
    mysql: (db) =>
      db
        .update(mysqlSchema.trackedScrapePasses)
        .set({ finishedAt: finishedAtMs })
        .where(eq(mysqlSchema.trackedScrapePasses.id, passId)),
  });
}
