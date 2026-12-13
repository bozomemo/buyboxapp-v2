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
import { bandStaleness } from './band-staleness';

export type Scope = { brand?: string; market?: string };
type Product = {
  id: string;
  name: string;
  market: string;
  brand: string;
  brandId: string | null;
  groupId: string | null;
  tracking: boolean;
  added: number;
  scanned: number | null;
  psf: string | null;
  tolerance: string | null;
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
type Finding = {
  id: string;
  brand: string;
  brandId: string;
  market: string;
  kind: string;
  basis: string;
  since: number;
  product: string | null;
  ref: string | null;
  label: string;
  seller: string | null;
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
      LEFT JOIN brand_product_cards c ON c.tracked_product_id=p.id
      LEFT JOIN (${trackedProductsRepo.linkedProductBrands(end)}) inferred ON p.watched_brand_id IS NULL AND inferred.brand_product_id=c.brand_product_id`;
      const where = sql`(w.is_own_brand OR p.watched_brand_id IS NULL)
      AND p.added_at <= ${end}
      ${scope.market ? sql`AND p.marketplace_code=${scope.market}` : sql.empty()}
      ${scope.brand ? sql`AND coalesce(w.label,inferred.label)=${scope.brand}` : sql.empty()}`;
      const products = await query<Product>(sql`
      SELECT p.id, coalesce(nullif(p.label,''),p.product_ref) name, p.marketplace_code market,
        coalesce(w.label, inferred.label, 'Markasız') brand, w.id "brandId", w.group_id "groupId",
        p.is_active tracking, p.added_at::float8 added, p.last_scraped_at::float8 scanned,
        (b.reference_price * c.unit_multiplier)::text psf, a.value tolerance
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
      const scoped = sql`SELECT p.id ${cardScope} WHERE ${where}`;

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
      const findings = await query<Finding>(sql`
      SELECT f.id,w.label brand,w.id "brandId",w.marketplace_code market,f.kind,f.basis,f.first_seen_at::float8 since,
        f.payload::jsonb#>>'{subject,trackedProductId}' product,
        coalesce(f.payload::jsonb->>'sellerRef', f.payload::jsonb#>>'{subject,sellerRef}') ref,
        coalesce(f.payload::jsonb#>>'{subject,label}',f.payload::jsonb#>>'{subject,name}',w.label) label,
        f.payload::jsonb->>'sellerName' seller
      FROM brand_findings f JOIN watched_brands w ON w.id=f.watched_brand_id
      WHERE w.is_own_brand AND f.first_seen_at<=${end} AND (f.resolved_at IS NULL OR f.resolved_at>${end})
        ${scope.market ? sql`AND w.marketplace_code=${scope.market}` : sql.empty()}
        ${scope.brand ? sql`AND w.label=${scope.brand}` : sql.empty()}
      ORDER BY f.first_seen_at DESC,f.id`);
      const discounts = await query<{ product: string; ref: string; price: string; at: number }>(sql`
      SELECT o.tracked_product_id product,o.seller_ref ref,min(o.price)::text price,(array_agg(o.observed_at ORDER BY o.price,o.observed_at DESC))[1]::float8 at
      FROM tracked_product_observations o JOIN (${scoped}) cards ON cards.id=o.tracked_product_id
      JOIN brand_product_cards c ON c.tracked_product_id=o.tracked_product_id
      JOIN brand_products b ON b.id=c.brand_product_id
      WHERE o.status='ok' AND o.observed_at BETWEEN ${sinceMs} AND ${end}
        AND o.offered_stock IS DISTINCT FROM 0 AND o.price>0 AND o.price < b.reference_price*c.unit_multiplier AND o.seller_ref IS NOT NULL
      GROUP BY o.tracked_product_id,o.seller_ref`);

      function seller(market: string, ref: string): Store {
        return { market, ref, name: byKey.get(market + '::' + ref)?.name || ref };
      }
      const cuts = discounts
        .flatMap((row) => {
          const card = byId.get(row.product)!;
          if (!card.psf || BigInt(card.psf) <= 0n) return [];
          const pct = (Number(BigInt(card.psf) - BigInt(row.price)) * 100) / Number(card.psf);
          const override = Number(card.tolerance?.trim() || NaN);
          const threshold = override >= 0 && override <= 100 ? override : rules.thresholds.referenceBelowPct;
          return pct > threshold ? [{ ...row, store: seller(card.market, row.ref), pct, threshold }] : [];
        })
        .sort((a, b) => b.pct - a.pct || b.at - a.at);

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
          const account = byKey.get(p.market + '::' + ref);
          const verdict =
            p.brandId && p.groupId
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
          entries.set(ref, { store: seller(p.market, ref), verdict, brand: p.brand });
        }
        sellersByBrand.set(key, entries);
      }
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
