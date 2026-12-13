import {
  trackedProductsRepo,
  brandProductsRepo,
  competitorSellersRepo,
  postgresSchema,
  sqliteSchema,
} from '@buybox/db';
import { and, eq, sql } from 'drizzle-orm';
import { readCompanyDirectory } from './company-directory';
import { seriesBySeller } from '@/lib/tracked-product-sellers';

type Cards = Awaited<ReturnType<typeof brandProductsRepo.listBrandProductCardDetails>>;
type Db = Parameters<typeof trackedProductsRepo.latestTrackedProductObservations>[0];

type Target = NonNullable<Awaited<ReturnType<typeof trackedProductsRepo.getTrackedProduct>>>;
type Link =
  Awaited<ReturnType<typeof brandProductsRepo.cardLinksForTrackedProducts>> extends Map<string, infer L>
    ? L
    : never;

type Offer = { ref: string; qty: number | null; pack: number; scannedAt: number | null };
const MAX_SCAN_GAP_MS = 30 * 60 * 1000;

// Match only accounts actually present on these cards. Never divide one company's
// inventory between several storefronts, or add together duplicate HB offers.
export function projectedStock(
  company: (market: string, ref: string) => string | undefined,
  refs: string[],
  targetPack: number,
  scannedAt: number | null,
  offers: Offer[],
) {
  const targets = new Map<string, string | null>();
  for (const ref of new Set(refs)) {
    const key = company('trendyol', ref);
    if (key) targets.set(key, targets.has(key) ? null : ref);
  }
  const sources = new Map<string, Offer | null>();
  for (const offer of offers) {
    const key = company('hepsiburada', offer.ref);
    if (!key || !targets.get(key)) continue;
    const prev = sources.get(key);
    const same =
      prev &&
      prev.ref === offer.ref &&
      prev.pack === offer.pack &&
      prev.qty === offer.qty &&
      prev.scannedAt === offer.scannedAt;
    sources.set(key, prev === undefined || same ? offer : null);
  }
  const result = new Map<string, number>();
  for (const [key, source] of sources) {
    const ref = targets.get(key);
    if (!source || !ref || source.qty == null || !Number.isSafeInteger(source.qty) || source.qty < 0)
      continue;
    if (!key.startsWith('group:')) {
      // Automatic matches are indicative only, for the same pack and nearby checks.
      if (
        source.pack !== targetPack ||
        scannedAt == null ||
        source.scannedAt == null ||
        Math.abs(scannedAt - source.scannedAt) > MAX_SCAN_GAP_MS
      )
        continue;
    }
    result.set(ref, Math.floor((source.qty * source.pack) / targetPack));
  }
  return result;
}
export async function matchedSellerStocks(db: Db, target: Target, link: Link | undefined, refs: string[]) {
  const result = new Map<string, number>();
  if (target.marketplaceCode !== 'trendyol' || !target.isActive || !refs.length) return result;
  const packs = new Map<string, number>();
  const scans = new Map<string, number | null>();
  const targetPack = link?.unitMultiplier ?? 1;
  if (link) {
    const cards = await brandProductsRepo.listBrandProductCardDetails(db, link.brandProductId);
    for (const c of cards)
      if (c.isActive && c.marketplaceCode === 'hepsiburada') {
        packs.set(c.trackedProductId, c.unitMultiplier);
        scans.set(c.trackedProductId, c.lastScrapedAt);
      }
  }
  if (target.barcode?.trim() && db.dialect !== 'mysql') {
    const p = sqliteSchema.trackedProducts;
    const t = postgresSchema.trackedProducts;
    const matches =
      db.dialect === 'postgres'
        ? await db.db
            .select({ id: t.id, lastScrapedAt: t.lastScrapedAt })
            .from(t)
            .where(
              and(eq(t.barcode, target.barcode), eq(t.marketplaceCode, 'hepsiburada'), eq(t.isActive, true)),
            )
        : await db.db
            .select({ id: p.id, lastScrapedAt: p.lastScrapedAt })
            .from(p)
            .where(
              and(eq(p.barcode, target.barcode), eq(p.marketplaceCode, 'hepsiburada'), eq(p.isActive, true)),
            );
    const links = await brandProductsRepo.cardLinksForTrackedProducts(
      db,
      matches.map((m) => m.id),
    );
    for (const { id, lastScrapedAt } of matches) {
      scans.set(id, lastScrapedAt);
      const other = links.get(id);
      if (link && other && link.brandProductId !== other.brandProductId) continue;
      if (!packs.has(id)) packs.set(id, targetPack); // Identical barcode denotes the same retail pack.
    }
  }
  if (!packs.size) return result;
  if (db.dialect === 'postgres') {
    const [directory, latest] = await Promise.all([
      readCompanyDirectory(db),
      trackedProductsRepo.latestTrackedProductObservationsFor(db, [...packs.keys()]),
    ]);
    const offers = [...latest].flatMap(([id, rows]) =>
      rows.flatMap((o) =>
        o.status === 'ok' && o.sellerRef
          ? [
              {
                ref: o.sellerRef,
                qty: o.offeredStock ?? null,
                pack: packs.get(id)!,
                scannedAt: scans.get(id) ?? null,
              },
            ]
          : [],
      ),
    );
    return projectedStock(directory.company, refs, targetPack, target.lastScrapedAt ?? null, offers);
  }

  const members = await competitorSellersRepo.sellersByRefs(db, 'trendyol', refs);
  const targets = new Map<string, string | null>();
  for (const m of members) if (m.groupId) targets.set(m.groupId, targets.has(m.groupId) ? null : m.sellerRef);
  if (!targets.size) return result;

  const round =
    db.dialect === 'sqlite' &&
    target.lastScrapedAt != null &&
    db.db.get(sql`select 1 from sqlite_master where type='table' and name='local_paired_stock_round'`)
      ? db.db.get<{ hb: string; ty_at: number | null; hb_at: number | null; stocks: string | null }>(
          sql`select hb,ty_at,hb_at,stocks from local_paired_stock_round where ty=${target.id} order by started desc limit 1`,
        )
      : undefined;
  let offers: { ref: string; qty: number }[];
  if (round) {
    const pack = packs.get(round.hb);
    if (!pack || round.ty_at !== target.lastScrapedAt || !round.hb_at || !round.stocks) return result;
    const snapshot: { ref: string; qty: number }[] = JSON.parse(round.stocks);
    offers = snapshot
      .filter((o) => Number.isSafeInteger(o.qty) && o.qty >= 0)
      .map((o) => ({ ref: o.ref, qty: Math.floor((o.qty * pack) / targetPack) }));
  } else {
    const latest = await trackedProductsRepo.latestTrackedProductObservationsFor(db, [...packs.keys()]);
    offers = [...latest].flatMap(([id, rows]) =>
      rows.flatMap((o) =>
        o.status === 'ok' && o.sellerRef && o.offeredStock != null && o.offeredStock >= 0
          ? [{ ref: o.sellerRef, qty: Math.floor((o.offeredStock * packs.get(id)!) / targetPack) }]
          : [],
      ),
    );
  }
  const hb = await competitorSellersRepo.sellersByRefs(db, 'hepsiburada', [
    ...new Set(offers.map((o) => o.ref)),
  ]);
  const groups = new Map(hb.map((m) => [m.sellerRef, m.groupId]));
  const quantities = new Map<string, Set<number>>();
  for (const o of offers) {
    const group = groups.get(o.ref);
    const ref = group && targets.get(group);
    if (!ref) continue;
    const values = quantities.get(ref) ?? new Set<number>();
    values.add(o.qty);
    quantities.set(ref, values);
  }
  for (const [ref, values] of quantities) if (values.size === 1) result.set(ref, [...values][0]!);
  return result;
}

export async function hepsiburadaStock(db: Db, cards: Cards) {
  const hbCards = cards.filter((card) => card.marketplaceCode === 'hepsiburada');
  const source = hbCards.find((card) => card.isPrimary) ?? (hbCards.length === 1 ? hbCards[0] : undefined);
  if (!source) return null;
  const look = await trackedProductsRepo.latestTrackedProductObservations(db, source.trackedProductId);
  const sellers = seriesBySeller(look, look[0]?.observedAt ?? null);
  const stocks = sellers.flatMap((s) => (s.current?.offeredStock == null ? [] : [s.current.offeredStock]));
  if (!stocks.length) return null;
  const units = stocks.reduce((sum, n) => sum + n, 0) * source.unitMultiplier;
  return (stocks.length < sellers.length ? 'en az ' : '') + units.toLocaleString('tr-TR');
}
