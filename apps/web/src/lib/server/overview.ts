import { priceReports } from './buybox-prices';
import { sql } from 'drizzle-orm';
import { resolveSellerPolicy } from '@buybox/core';
import { trackedProductsRepo, type sellerPoliciesRepo } from '@buybox/db';
import {
  isJobEnabled,
  isSystemPaused,
  SWEEP_TRACKED_PRODUCTS_JOB,
  SWEEP_LISTED_PRODUCTS_JOB,
} from '@buybox/jobs';
import { bounds, type DateRange } from '@/components/brand-date/dates';
import { getAppDb } from './db';
import { accountQuery, companyDirectory, type StoreAccount } from './company-directory';
import { toSellerPolicyRules } from './seller-policy-rules';
import { readAuditThresholds } from './audit-thresholds';
import { periodFindings, type AuditCard, type OfferFacts } from './overview-findings';
import { bandStaleness } from './band-staleness';

export type Scope = { all?: boolean; linked?: boolean; brand?: string; market?: string };
type Product = AuditCard & {
  stockName: string | null;
  unitPrice: string | null;
  barcode: string | null;
  desi: number | null;
  added: number;
  tracking: boolean;
  scanned: number | null;
};
type Look = {
  id: string;
  at: number;
  price: string | null;
  effective: string | null;
  winner: string | null;
  refs: string[] | null;
  offered: boolean;
  available: boolean;
};
type Alarm = {
  id: string;
  product: string;
  ref: string | null;
  seller: string | null;
  kind: 'belowMin' | 'aboveMax';
  since: number;
  last: number;
  until: number | null;
  limit: string;
  price: string;
  basis: string;
};
export type Store = { name: string; market: string; ref: string };
type Firm = Map<string, Store>;
const day = 86400000;
const sortedFirms = (firms: Map<string, Firm>, exclude?: Map<string, Firm>) =>
  [...firms]
    .filter(([key]) => !exclude?.has(key))
    .map(([, stores]) => [...stores.values()].sort((a, b) => a.market.localeCompare(b.market)))
    .sort((a, b) => a[0]!.name.localeCompare(b[0]!.name, 'tr'));

export async function readOverview(range: DateRange, scope: Scope = {}) {
  const appDb = getAppDb();
  if (appDb.dialect !== 'postgres') throw new Error('Dönem özeti PostgreSQL bağlantısı gerektirir.');
  const { sinceMs, untilMs } = bounds(range);
  const now = Date.now();
  const end = Math.min(now, untilMs);
  const [rules, paused, sweep, listed, freshness] = await Promise.all([
    readAuditThresholds(),
    isSystemPaused(appDb),
    isJobEnabled(appDb, SWEEP_TRACKED_PRODUCTS_JOB),
    isJobEnabled(appDb, SWEEP_LISTED_PRODUCTS_JOB),
    bandStaleness(appDb, now),
  ]);
  return appDb.db.transaction(
    async (tx) => {
      const query = async <T extends Record<string, unknown>>(statement: ReturnType<typeof sql>) =>
        (await tx.execute<T>(statement)).rows;
      const markets = await query<{ code: string; name: string }>(sql`
      SELECT code,display_name name FROM marketplaces WHERE enabled OR EXISTS
        (SELECT 1 FROM tracked_products p WHERE p.marketplace_code=marketplaces.code) ORDER BY code DESC`);
      const labels = await query<{ name: string }>(sql`
      SELECT DISTINCT label name FROM watched_brands WHERE is_own_brand ORDER BY name`);
      // Resolve a missing label from the stock product's explicitly branded cards.
      // Do this before filtering by marketplace. Never borrow another marketplace's
      // watched-brand ID or policies, or guess between distinct brands.
      const cardScope = sql`
      FROM tracked_products p
      LEFT JOIN watched_brands w ON w.id=p.watched_brand_id
      LEFT JOIN brand_product_cards c ON c.tracked_product_id=p.id AND c.linked_at<=${end}
      LEFT JOIN (${trackedProductsRepo.linkedProductBrands(end)}) inferred ON p.watched_brand_id IS NULL AND inferred.brand_product_id=c.brand_product_id`;
      const where = sql`(w.is_own_brand OR p.watched_brand_id IS NULL)
      AND p.is_active AND p.added_at <= ${end}
      ${scope.linked ? sql`AND c.tracked_product_id IS NOT NULL` : scope.all ? sql.empty() : sql`AND ((p.is_favourite AND (p.favourited_at IS NULL OR p.favourited_at<=${end})) OR c.tracked_product_id IS NOT NULL)`}
      ${scope.market ? sql`AND p.marketplace_code=${scope.market}` : sql.empty()}
      ${scope.brand ? sql`AND coalesce(w.label,inferred.label)=${scope.brand}` : sql.empty()}`;
      const products = await query<Product>(sql`
      SELECT p.id, coalesce(nullif(p.label,''),p.product_ref) name, p.marketplace_code market,
        coalesce(w.label, inferred.label, 'Markasız') brand, w.id "brandId", w.group_id "groupId",
        p.category_ref "categoryRef", p.category_name "categoryName",
        p.via_brand_ref "viaBrandRef",p.via_search_term "viaSearchTerm",
        (w.brand_ref IS NOT NULL) "brandRefSearched",c.unit_multiplier multiplier,
        p.is_active tracking, p.added_at::float8 added, p.last_scraped_at::float8 scanned,
        b.name "stockName",b.barcode,b.unit_price::text "unitPrice",b.desi,(b.reference_price * c.unit_multiplier)::text psf, a.value tolerance
      ${cardScope}
      LEFT JOIN brand_products b ON b.id=c.brand_product_id
      LEFT JOIN app_settings a ON a.key='brandAudit.productTolerance.' || b.id
      WHERE ${where} ORDER BY p.label,p.id`);
      const accounts = await query<StoreAccount>(accountQuery);
      const policy = toSellerPolicyRules(
        await query<sellerPoliciesRepo.SellerPolicyRow & Record<string, unknown>>(sql`
      SELECT id, watched_brand_group_id "watchedBrandGroupId", watched_brand_id "watchedBrandId",
        marketplace_code "marketplaceCode", seller_ref "sellerRef", tax_number "taxNumber",
        status,note,created_at "createdAt",updated_at "updatedAt" FROM seller_policies`),
      );
      const byKey = new Map(accounts.map((a) => [a.key, a]));
      const directory = companyDirectory(accounts);
      const firmOf = (key: string) => {
        const account = byKey.get(key);
        return account ? (directory.company(account.marketplaceCode, account.sellerRef) ?? key) : key;
      };
      const byId = new Map(products.map((p) => [p.id, p]));
      const scoped = sql`SELECT p.id, c.unit_multiplier, c.brand_product_id ${cardScope} WHERE ${where}`;

      // A successful observation replaces the whole offer set. Carry the last known set
      // forward until the next change, including an explicit noOffers observation.
      const looks = await query<Look>(sql`
      WITH cards AS (${scoped}), history AS (
        SELECT o.* FROM cards c JOIN tracked_product_observations o ON o.tracked_product_id=c.id
        WHERE o.status IN ('ok','noOffers') AND o.observed_at BETWEEN ${sinceMs} AND ${end}
        UNION ALL
        SELECT o.* FROM cards c CROSS JOIN LATERAL (
          SELECT observed_at FROM tracked_product_observations
          WHERE tracked_product_id=c.id AND observed_at < ${sinceMs} AND status IN ('ok','noOffers')
          ORDER BY observed_at DESC LIMIT 1
        ) prior JOIN tracked_product_observations o ON o.tracked_product_id=c.id AND o.observed_at=prior.observed_at
        WHERE o.status IN ('ok','noOffers')
      )
      SELECT tracked_product_id id, observed_at::float8 at,
        max(price) FILTER (WHERE rank=1 AND status='ok' AND price>0 AND offered_stock IS DISTINCT FROM 0)::text price,
        max(coalesce(final_price,price)) FILTER (WHERE rank=1 AND status='ok')::text effective,
        max(seller_ref) FILTER (WHERE rank=1 AND status='ok') winner,
        array_agg(DISTINCT seller_ref) FILTER (WHERE status='ok' AND seller_ref IS NOT NULL AND offered_stock IS DISTINCT FROM 0) refs,
        bool_or(status='ok') offered,
        bool_or(status='ok' AND offered_stock IS DISTINCT FROM 0) available
      FROM history GROUP BY tracked_product_id,observed_at ORDER BY observed_at`);
      const alarms = await query<Alarm>(sql`
      SELECT v.id,v.tracked_product_id product,v.seller_ref ref,v.seller_name seller,v.kind,
        v.first_seen_at::float8 since,v.last_seen_at::float8 last,v.resolved_at::float8 until,
        v.threshold_applied::text "limit",v.observed_price::text price,v.basis
      FROM band_violations v JOIN (${scoped}) cards ON cards.id=v.tracked_product_id
      WHERE v.first_seen_at<=${end} AND (v.resolved_at IS NULL OR v.resolved_at>${sinceMs})
      ORDER BY v.first_seen_at,v.id`);
      const offers = await query<OfferFacts>(sql`
        WITH observations AS (
          SELECT o.tracked_product_id product,o.seller_ref ref,o.seller_name name,
            o.price,o.observed_at,b.reference_price*c.unit_multiplier psf,
            min(o.price) OVER look lowest, avg(o.price) OVER look mean
          FROM tracked_product_observations o JOIN (${scoped}) c ON c.id=o.tracked_product_id
          LEFT JOIN brand_products b ON b.id=c.brand_product_id
          WHERE o.status='ok' AND o.observed_at BETWEEN ${sinceMs} AND ${end}
            AND o.offered_stock IS DISTINCT FROM 0 AND o.price>0
          WINDOW look AS (PARTITION BY o.tracked_product_id,o.observed_at)
        )
        SELECT product,ref,max(name) name,min(observed_at)::float8 "first",max(observed_at)::float8 "last",
          count(*)::int "count", (count(*) FILTER (WHERE price=lowest))::int cheapest,
          avg((price-mean)*100.0/mean)::float8 deviation, min(price)::text lowest,
          (array_agg(observed_at ORDER BY price,observed_at DESC))[1]::float8 "lowestAt",
          (count(*) FILTER (WHERE price<psf))::int below,
          (max(observed_at) FILTER (WHERE price<psf))::float8 "lastBelow"
        FROM observations WHERE ref IS NOT NULL GROUP BY product,ref ORDER BY product,ref`);

      function seller(market: string, ref: string): Store {
        return { market, ref, name: byKey.get(market + '::' + ref)?.name || ref };
      }
      function verdictFor(p: AuditCard, ref: string) {
        const account = byKey.get(p.market + '::' + ref);
        return p.brandId && p.groupId
          ? resolveSellerPolicy(
              policy,
              {
                marketplaceCode: p.market,
                sellerRef: ref,
                taxNumber: account?.storedTax || account?.resolvedTax || null,
              },
              { watchedBrandId: p.brandId, watchedBrandGroupId: p.groupId },
            ).verdict
          : 'undefined';
      }
      const { findings, cuts } = periodFindings(
        byId,
        offers,
        rules.thresholds,
        end,
        policy,
        verdictFor,
        seller,
      );
      const current = new Map<string, Look>();
      const active = new Map<string, number>();
      const share = new Map<string, { store: Store; wins: number }>();
      let cursor = 0,
        totalPrice = 0n,
        withPrice = 0;
      function update(look: Look, diff: 1 | -1) {
        if (look.price) {
          totalPrice += BigInt(look.price) * BigInt(diff);
          withPrice += diff;
        }
        const market = byId.get(look.id)!.market;
        for (const ref of look.refs ?? []) {
          const key = firmOf(market + '::' + ref);
          const count = (active.get(key) ?? 0) + diff;
          if (count) active.set(key, count);
          else active.delete(key);
        }
      }
      function advance(at: number) {
        while (cursor < looks.length && looks[cursor]!.at <= at) {
          const look = looks[cursor++]!;
          const prev = current.get(look.id);
          if (prev) update(prev, -1);
          update(look, 1);
          current.set(look.id, look);
          if (look.at >= sinceMs && look.winner && look.price) {
            const market = byId.get(look.id)!.market;
            const key = market + '::' + look.winner;
            const item = share.get(key) ?? { store: seller(market, look.winner), wins: 0 };
            item.wins += 1;
            share.set(key, item);
          }
        }
      }
      function firmsAtBoundary() {
        const map = new Map<string, Firm>();
        for (const look of current.values()) {
          const market = byId.get(look.id)!.market;
          for (const ref of look.refs ?? []) {
            const key = market + '::' + ref,
              id = firmOf(key);
            const members = map.get(id) ?? new Map<string, Store>();
            members.set(key, seller(market, ref));
            map.set(id, members);
          }
        }
        return map;
      }
      advance(sinceMs);
      const start = firmsAtBoundary();
      const startKnown = current.size > 0;
      const initial = new Map(current);
      const trend: { at: number; price: string | null; sellers: number | null }[] = [];
      const step = Math.max(1, Math.ceil((end - sinceMs + 1) / (day * 100))) * day;
      for (let date = sinceMs; date <= end; date += step) {
        const at = Math.min(date + step - 1, end);
        advance(at);
        trend.push({
          at,
          price: withPrice ? String(totalPrice / BigInt(withPrice)) : null,
          sellers: current.size ? active.size : null,
        });
      }
      const finish = firmsAtBoundary();
      const known = current.size > 0;
      const cohorts = {
        start: startKnown ? sortedFirms(start) : null,
        active: known ? sortedFirms(finish) : null,
        new: startKnown && known ? sortedFirms(finish, start) : null,
        old: startKnown && known ? sortedFirms(start, finish) : null,
      };
      const violations = alarms
        .filter((a) => a.until === null || a.until > end)
        .map((a) => {
          const last = current.get(a.product);
          // The stored price may have been confirmed again after a historical cut-off.
          const amount =
            a.last <= end
              ? a.price
              : last?.winner === a.ref
                ? ((a.basis === 'shelf' ? last?.price : last?.effective) ?? null)
                : null;
          const pct =
            amount && BigInt(a.limit) > 0n
              ? Number(((BigInt(amount) - BigInt(a.limit)) * 10000n) / BigInt(a.limit)) / 100
              : null;
          return { ...a, price: amount, pct };
        });
      const sellersByBrand = new Map<string, Map<string, { store: Store; verdict: string; brand: string }>>();
      for (const [id, look] of current) {
        const p = byId.get(id)!;
        const key = p.brand + '::' + p.market;
        const entries = sellersByBrand.get(key) ?? new Map();
        for (const ref of look.refs ?? []) {
          if (entries.has(ref)) continue;
          const verdict = verdictFor(p, ref);
          entries.set(ref, { store: seller(p.market, ref), verdict, brand: p.brand });
        }
        sellersByBrand.set(key, entries);
      }
      const prices = await priceReports(
        appDb,
        products.map((p) => {
          const latest = current.get(p.id);
          return {
            ...p,
            name: p.stockName || p.name,
            seller: latest?.winner ? seller(p.market, latest.winner).name : null,
            price: latest?.price ?? null,
            effective: latest?.effective ?? null,
          };
        }),
        rules.thresholds.referenceBelowPct,
        end,
      );
      const cards = products.map((p) => {
        const look = current.get(p.id),
          before = initial.get(p.id);
        return {
          id: p.id,
          name: p.name,
          brand: p.brand,
          market: p.market,
          psf: p.psf,
          tracking: p.tracking,
          added: p.added,
          scanned: p.scanned && p.scanned <= end ? p.scanned : (look?.at ?? null),
          offered: look?.offered ?? null,
          available: look?.available ?? null,
          before: before?.available ?? null,
          price: look?.price ?? null,
        };
      });
      return {
        brands: labels.map((l) => l.name),
        markets,
        cards,
        prices,
        cohorts,
        trend,
        findings,
        violations,
        cuts,
        sellers: [...sellersByBrand.values()].flatMap((entries) => [...entries.values()]),
        buybox: [...share.values()].sort((a, b) => b.wins - a.wins),
        initialViolations: alarms.filter((a) => a.since <= sinceMs).length,
        periodEnd: end,
        sinceMs,
        paused,
        autoScan: !paused && (sweep || listed),
        stale: freshness
          .filter((m) => m.stale && (!scope.market || scope.market === m.marketplaceCode))
          .map((m) => m.displayName),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

export type Overview = Awaited<ReturnType<typeof readOverview>>;
