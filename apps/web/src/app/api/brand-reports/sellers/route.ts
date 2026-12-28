/**
 * Who sells the brands we own, and how (doc 06 §12.4, Faz 4).
 *
 * The brand-side counterpart of `/api/competitors/sellers`, and deliberately a separate route.
 * That one asks "who competes with us on the listings we sell" and therefore aggregates through
 * `listings`; a brand owner auditing Whiskas may have no listing on the marketplace at all, so
 * the question has to be asked of `tracked_products` instead.
 *
 * One thing is shared, and it is the important one: **seller identity**. Both routes read
 * `competitor_sellers` for the durable name, the operator's cross-marketplace group and their
 * note, so a company an operator named once is that company on both screens (doc 05 §5).
 *
 * Every figure is aggregated **in SQL** (`brandReportsRepo`). A brand sweep puts thousands of
 * products behind this question — 887 for Whiskas, 4,863 for Royal Canin — and a route that
 * fetched rows and totalled them in JS would not fail, it would quietly answer from whatever
 * slice it managed to fetch.
 */
import { NextResponse } from 'next/server';
import { and, or, like, eq, gte, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { resolveSellerPolicy, type SellerPolicyRule } from '@buybox/core';
import { toSellerPolicyRules } from '@/lib/server/seller-policy-rules';
import {
  newId,
  brandReportsRepo,
  trackedProductsRepo,
  competitorSellersRepo,
  sellerIdentitiesRepo,
  sellerPoliciesRepo,
  postgresSchema,
  sqliteSchema,
  watchedBrandsRepo,
} from '@buybox/db';
import { getAppDb } from '@/lib/server/db';
import { withPermission } from '@/lib/server/auth/guard';

import { sellerActivity } from '@/lib/server/seller-activity';
import { accountQuery, companyDirectory } from '@/lib/server/company-directory';
import { companyKeys } from '@/lib/server/company-keys';
const DEFAULT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

async function getHandler(request: Request) {
  const params = new URL(request.url).searchParams;
  const appDb = getAppDb();
  const nowMs = Date.now();

  const untilMs = params.get('untilMs') ? Number(params.get('untilMs')) : nowMs;
  const sinceMs = params.get('sinceMs') ? Number(params.get('sinceMs')) : untilMs - DEFAULT_WINDOW_MS;
  if (!Number.isSafeInteger(sinceMs) || !Number.isSafeInteger(untilMs) || sinceMs > untilMs)
    return NextResponse.json({ error: 'Geçersiz dönem.' }, { status: 400 });
  const marketplaceCode = params.get('marketplaceCode') ?? undefined;
  const watchedBrandId = params.get('watchedBrandId') ?? undefined;
  const groupId = params.get('groupId') ?? undefined;

  const groups = await watchedBrandsRepo.listWatchedBrandGroups(appDb);
  const brands = await watchedBrandsRepo.listWatchedBrands(appDb);

  /**
   * The brand scope, resolved here rather than in the query.
   *
   * A group is expanded to its brands' ids — one flat `IN` instead of a third join — and the
   * empty result of that expansion is passed through as an empty list, which the repository
   * reads as "no brand matches". A group with no brands in it must report nothing; falling back
   * to "no restriction" would silently widen a newly created group's report to every brand the
   * install watches, which is the one wrong answer that still looks plausible.
   */
  const watchedBrandIds =
    watchedBrandId !== undefined
      ? [watchedBrandId]
      : groupId !== undefined
        ? brands.filter((b) => b.groupId === groupId).map((b) => b.id)
        : undefined;

  const window = { sinceMs, untilMs, marketplaceCode, watchedBrandIds, linkedBrandAt: untilMs };

  const deviationBySeller = new Map<string, number>();
  if (appDb.dialect === 'postgres') {
    const {
      trackedProductObservations: o,
      trackedProducts: p,
      brandProductCards: c,
      brandProducts: b,
    } = postgresSchema;
    const cardPsf = sql`${b.referencePrice}::numeric * ${c.unitMultiplier}`;
    const productDeviations = appDb.db
      .select({
        marketplace: p.marketplaceCode,
        seller: o.sellerRef,
        deviation: sql<number>`(avg(${o.price}::numeric) / (${cardPsf}) - 1) * 100`.as('product_deviation'),
      })
      .from(o)
      .innerJoin(p, eq(p.id, o.trackedProductId))
      .innerJoin(c, eq(c.trackedProductId, p.id))
      .innerJoin(b, eq(b.id, c.brandProductId))
      .where(
        and(
          gte(o.observedAt, sinceMs),
          lte(o.observedAt, untilMs),
          eq(o.status, 'ok'),
          isNotNull(o.sellerRef),
          sql`${o.price} > 0 and (${cardPsf}) > 0`,
          marketplaceCode === undefined ? undefined : eq(p.marketplaceCode, marketplaceCode),
          watchedBrandIds === undefined
            ? undefined
            : trackedProductsRepo.reportBrandWhere(p, watchedBrandIds, untilMs),
        ),
      )
      .groupBy(p.marketplaceCode, o.sellerRef, p.id, b.referencePrice, c.unitMultiplier)
      .as('products');
    const deviations = await appDb.db
      .select({
        marketplace: productDeviations.marketplace,
        seller: productDeviations.seller,
        average: sql<number>`avg(${productDeviations.deviation})::float8`,
      })
      .from(productDeviations)
      .groupBy(productDeviations.marketplace, productDeviations.seller);
    for (const row of deviations)
      if (row.seller) deviationBySeller.set(row.marketplace + '::' + row.seller, Number(row.average));
  } else if (appDb.dialect === 'sqlite') {
    const {
      trackedProductObservations: o,
      trackedProducts: p,
      brandProductCards: c,
      brandProducts: b,
    } = sqliteSchema;
    const cardPsf = sql`cast(substr(${b.referencePrice}, 2) as real) * ${c.unitMultiplier}`;
    const productDeviations = appDb.db
      .select({
        marketplace: p.marketplaceCode,
        seller: o.sellerRef,
        deviation: sql<number>`(avg(cast(substr(${o.price}, 2) as real)) / (${cardPsf}) - 1) * 100`.as(
          'product_deviation',
        ),
      })
      .from(o)
      .innerJoin(p, eq(p.id, o.trackedProductId))
      .innerJoin(c, eq(c.trackedProductId, p.id))
      .innerJoin(b, eq(b.id, c.brandProductId))
      .where(
        and(
          gte(o.observedAt, sinceMs),
          lte(o.observedAt, untilMs),
          eq(o.status, 'ok'),
          isNotNull(o.sellerRef),
          sql`substr(${o.price}, 1, 1) = '1' and substr(${b.referencePrice}, 1, 1) = '1' and (${cardPsf}) > 0`,
          marketplaceCode === undefined ? undefined : eq(p.marketplaceCode, marketplaceCode),
          watchedBrandIds === undefined ? undefined : inArray(p.watchedBrandId, watchedBrandIds),
        ),
      )
      .groupBy(p.marketplaceCode, o.sellerRef, p.id)
      .as('products');
    const deviations = await appDb.db
      .select({
        marketplace: productDeviations.marketplace,
        seller: productDeviations.seller,
        average: sql<number>`avg(${productDeviations.deviation})`,
      })
      .from(productDeviations)
      .groupBy(productDeviations.marketplace, productDeviations.seller);
    for (const row of deviations)
      if (row.seller) deviationBySeller.set(row.marketplace + '::' + row.seller, Number(row.average));
  }

  /**
   * The policy verdict is only asked when the report is scoped to **one brand**, because a
   * verdict is only meaningful for one brand: the same firm is routinely Whiskas' authorised
   * distributor and unknown for Royal Canin, and a single chip over a group-wide report would
   * have to pick one of those to show. Scoped wider, the column reads "marka seçin" rather than
   * a number that averages two different answers.
   */
  const scopedBrand = watchedBrandId ? brands.find((b) => b.id === watchedBrandId) : undefined;

  const [aggregates, unidentifiedCount, knownSellers, sellerGroups, policyRows, buyboxShare, identities] =
    await Promise.all([
      brandReportsRepo.brandSellerAggregatesInRange(appDb, window),
      brandReportsRepo.countUnidentifiedTrackedObservations(appDb, window),
      competitorSellersRepo.listCompetitorSellers(appDb, {}),
      competitorSellersRepo.listSellerGroups(appDb),
      scopedBrand
        ? sellerPoliciesRepo.listSellerPolicies(appDb, {
            watchedBrandGroupId: scopedBrand.groupId,
            watchedBrandIds: [scopedBrand.id],
          })
        : Promise.resolve([]),
      brandReportsRepo.brandBuyboxShare(appDb, window),
      sellerIdentitiesRepo.listSellerIdentitiesWithSellers(appDb),
    ]);
  // Review 2026-11-25 O9: which sellers are already resolved, so the table can say so.
  const identityBySeller = new Map(identities.map((i) => [`${i.marketplaceCode}::${i.sellerRef}`, i]));

  /**
   * Each seller's slice of the brand's whole buybox, keyed for the row loop below.
   *
   * A different question from `buyboxRate` beside it, and the two are reported together because
   * neither answers the other. `buyboxRate` is "when this seller was on a page, how often did
   * they win it" — a fact about the seller. This is "of every buybox moment across the brand,
   * how many were theirs" — a fact about the *market*, and the one a brand owner asks first:
   * a seller who wins 90% of their own appearances on two products is not the seller holding
   * the brand.
   */
  const shareBySeller = new Map(
    buyboxShare.rows.map((r) => [`${r.marketplaceCode}::${r.sellerRef ?? ''}`, r]),
  );

  const rules: SellerPolicyRule[] = toSellerPolicyRules(policyRows);

  const known = new Map(knownSellers.map((s) => [`${s.marketplaceCode}::${s.sellerRef}`, s]));
  const sellerGroupsById = new Map(sellerGroups.map((g) => [g.id, g]));

  const detached = new Set<string>();
  const profiles = new Map<string, { logo: string | null; mersis: string | null }>();
  if (appDb.dialect === 'postgres') {
    const t = postgresSchema.appSettings;
    const saved = await appDb.db
      .select({ key: t.key, value: t.value })
      .from(t)
      .where(or(like(t.key, 'brand.storefront.%'), like(t.key, 'brand.identity.detached.%')));
    for (const row of saved) {
      if (row.key.startsWith('brand.identity.detached.')) {
        if (row.value === 'true') detached.add(row.key.slice('brand.identity.detached.'.length));
        continue;
      }
      try {
        const v = JSON.parse(row.value);
        const url = typeof v?.logo === 'string' && URL.canParse(v.logo) ? new URL(v.logo) : null;
        const logo =
          url?.protocol === 'https:' && /\.(?:dsmcdn\.com|hepsiburada\.net)$/.test(url.hostname)
            ? url.href
            : null;
        profiles.set(row.key.slice('brand.storefront.'.length), {
          logo,
          mersis: typeof v?.mersis === 'string' && /^\d{16}$/.test(v.mersis) ? v.mersis : null,
        });
      } catch {
        continue;
      }
    }
  }
  const automatic = companyKeys(
    knownSellers.map((s) => {
      const key = s.marketplaceCode + '::' + s.sellerRef;
      const identity = identityBySeller.get(key);
      return {
        key,
        officialName: identity?.officialName,
        storedTax: s.taxNumber,
        resolvedTax: identity?.taxNumber,
      };
    }),
  );
  const activity = await sellerActivity(appDb, window, nowMs);
  const storefronts = await brandReportsRepo.storefrontActivity(appDb);
  const matches = new Map<string, Set<string>>();
  const matchKeys = new Map<string, string>();
  const taxMarkets = new Map<string, Set<string>>();
  for (const s of knownSellers) {
    const key = s.marketplaceCode + '::' + s.sellerRef;
    if (detached.has(s.id)) automatic.delete(key);
    const group = s.groupId ? 'group:' + s.groupId : automatic.get(key);
    if (!group) continue;
    matchKeys.set(key, group);
    const markets = matches.get(group) ?? new Set<string>();
    markets.add(s.marketplaceCode);
    matches.set(group, markets);
    if (
      group.startsWith('vkn:') &&
      (s.taxNumber || identityBySeller.get(key)?.taxNumber)?.trim() === group.slice(4)
    ) {
      const present = taxMarkets.get(group) ?? new Set<string>();
      present.add(s.marketplaceCode);
      taxMarkets.set(group, present);
    }
  }
  const sellers = aggregates.map((a) => {
    const storeKey = a.marketplaceCode + '::' + a.sellerRef;
    const periodActivity = activity.get(storeKey);
    const presence = storefronts.get(storeKey) ?? { status: 'unknown', offerCount: 0, lastOfferAt: null };
    const key = matchKeys.get(storeKey);
    const matchKind =
      key && (matches.get(key)?.size ?? 0) > 1
        ? key.startsWith('group:')
          ? 'manual'
          : (taxMarkets.get(key)?.size ?? 0) > 1
            ? 'tax'
            : 'title'
        : null;
    const identity = known.get(`${a.marketplaceCode}::${a.sellerRef}`);
    const group = identity?.groupId ? sellerGroupsById.get(identity.groupId) : undefined;
    // An inferred card contributes to counts, never to another marketplace's policy.
    const policy =
      scopedBrand && scopedBrand.marketplaceCode === a.marketplaceCode
        ? resolveSellerPolicy(
            rules,
            {
              marketplaceCode: a.marketplaceCode,
              sellerRef: a.sellerRef,
              taxNumber: identity?.taxNumber ?? null,
            },
            { watchedBrandId: scopedBrand.id, watchedBrandGroupId: scopedBrand.groupId },
          )
        : null;
    return {
      marketplaceCode: a.marketplaceCode,
      sellerRef: a.sellerRef,
      // The durable name when we have one, else the name the observations carried in this
      // window — an archive written before the seller was first registered would otherwise show
      // ids with no names at all.
      sellerName: identity?.sellerName ?? a.observedName,
      logo: profiles.get(a.marketplaceCode + '::' + a.sellerRef)?.logo ?? null,
      mersis: profiles.get(a.marketplaceCode + '::' + a.sellerRef)?.mersis ?? null,
      matchKind,
      presence,
      activity: periodActivity
        ? { ...periodActivity, inactive: periodActivity.inactive && presence.status === 'passive' }
        : null,
      autoKey: automatic.get(a.marketplaceCode + '::' + a.sellerRef) ?? null,
      vkn: (() => {
        const resolved = identityBySeller.get(a.marketplaceCode + '::' + a.sellerRef)?.taxNumber;
        if (identity?.taxNumber && resolved && identity.taxNumber !== resolved) return null;
        const value = identity?.taxNumber ?? resolved;
        return value && /^\d{10}$/.test(value) ? value : null;
      })(),
      groupId: identity?.groupId ?? null,
      groupName: group?.displayName ?? null,
      operatorNote: identity?.operatorNote ?? null,
      identity: (() => {
        const resolved = identityBySeller.get(`${a.marketplaceCode}::${a.sellerRef}`);
        return resolved ? { officialName: resolved.officialName, resolvedAt: resolved.resolvedAt } : null;
      })(),
      productCount: a.productCount,
      observationCount: a.observationCount,
      buyboxCount: a.buyboxCount,
      cheapestCount: a.cheapestCount,
      // Rates over the seller's own appearances — answerable from counts, and deliberately not
      // called a share of *time*, which would need the gaps between looks.
      //
      // The two are reported side by side because their **difference** is the finding. A seller
      // cheapest far more often than they hold the buybox is being beaten on delivery or seller
      // score; one holding the buybox without being cheapest is winning on something other than
      // price. Collapsing them into a single "performance" number would hide both.
      buyboxRate: a.observationCount > 0 ? a.buyboxCount / a.observationCount : 0,
      /**
       * Percent of the brand's entire buybox this seller holds, over stored looks. `0` when the
       * brand had no buybox moment at all in the window — the denominator, not the seller.
       */
      buyboxSharePct:
        buyboxShare.totalBuyboxLooks > 0
          ? ((shareBySeller.get(`${a.marketplaceCode}::${a.sellerRef}`)?.buyboxLooks ?? 0) * 100) /
            buyboxShare.totalBuyboxLooks
          : 0,
      cheapestRate: a.observationCount > 0 ? a.cheapestCount / a.observationCount : 0,
      avgDeviationPct: deviationBySeller.get(`${a.marketplaceCode}::${a.sellerRef}`) ?? null,
      /** `null` when the report is not scoped to one brand — see `scopedBrand` above. */
      verdict: policy?.verdict ?? null,
      minPrice: a.minPrice?.toString() ?? null,
      maxPrice: a.maxPrice?.toString() ?? null,
      firstSeenAt: a.firstSeenAt,
      lastSeenAt: a.lastSeenAt,
    };
  });

  return NextResponse.json({
    filters: {
      sinceMs,
      untilMs,
      marketplaceCode: marketplaceCode ?? null,
      watchedBrandId: watchedBrandId ?? null,
      groupId: groupId ?? null,
    },
    groups: groups.map((g) => ({ id: g.id, name: g.name })),
    brands: brands.map((b) => ({
      id: b.id,
      groupId: b.groupId,
      label: b.label,
      marketplaceCode: b.marketplaceCode,
    })),
    sellers,
    /**
     * Offers in the window that carried no merchant id and so are in nobody's row. Reported so
     * the screen can state its own blind spot: a list that silently dropped them would read as
     * exhaustive when it is not.
     */
    unidentifiedCount,
    /**
     * The denominator behind `buyboxSharePct`, and the unidentified slice of it.
     *
     * Both are stated rather than left implicit: a share is only readable next to what it is a
     * share of, and an unidentified holder is in the denominator but in no seller's row (see
     * `brandBuyboxShare`), so a screen that did not report it would have columns that do not
     * add up to 100% with no explanation on the page.
     */
    buybox: {
      totalLooks: buyboxShare.totalBuyboxLooks,
      unidentifiedLooks: buyboxShare.rows
        .filter((r) => r.sellerRef === null)
        .reduce((sum, r) => sum + r.buyboxLooks, 0),
    },
  });
}

export const GET = withPermission('view', getHandler);

export const POST = withPermission('catalogue.manage', async (request: Request, _context, auth) => {
  const body = await request.json().catch(() => null);
  if (body?.action === 'importProfile') {
    const fail = () =>
      NextResponse.json(
        { error: 'Açılmış Satıcı Bilgileri bölümünü içeren, bu mağazaya ait HTML dosyasını seçin.' },
        { status: 400 },
      );
    if (
      typeof body.ref !== 'string' ||
      typeof body.name !== 'string' ||
      !/^\d{10}$/.test(body.taxNumber) ||
      typeof body.officialName !== 'string' ||
      !body.officialName.trim() ||
      body.officialName.length > 400
    )
      return fail();
    const src = URL.canParse(body.source) ? new URL(body.source) : null;
    const logo = URL.canParse(body.logo) ? new URL(body.logo) : null;
    if (
      !src ||
      src.origin !== 'https://www.hepsiburada.com' ||
      !/^\/magaza\/[\w%-]+\/?$/i.test(src.pathname) ||
      !logo ||
      logo.origin !== 'https://images.hepsiburada.net' ||
      !logo.pathname.toLowerCase().includes('/' + body.ref.toLowerCase() + '-')
    )
      return fail();
    const db = getAppDb(),
      seller = await competitorSellersRepo.getCompetitorSeller(db, 'hepsiburada', body.ref);
    if (!seller || seller.sellerName.toLocaleLowerCase('tr') !== body.name.trim().toLocaleLowerCase('tr'))
      return fail();
    src.search = '?tab=profile';
    await sellerIdentitiesRepo.upsertSellerIdentity(db, {
      id: newId(),
      competitorSellerId: seller.id,
      officialName: body.officialName,
      taxNumber: body.taxNumber,
      taxOffice: null,
      registeredEmailAddress: null,
      address: typeof body.address === 'string' ? body.address.slice(0, 800) : null,
      cityName: null,
      countryName: null,
      listings: [],
      sourceUrl: src.href,
      parserVersion: 'local-hb-file-v1',
      resolvedAt: Date.now(),
    });
    if (db.dialect === 'postgres') {
      const t = postgresSchema.appSettings;
      const entry = {
        key: 'brand.storefront.hepsiburada::' + seller.sellerRef,
        value: JSON.stringify({
          logo: logo.href,
          mersis: typeof body.mersis === 'string' && /^\d{16}$/.test(body.mersis) ? body.mersis : null,
        }),
        updatedBy: auth.actor,
        updatedAt: Date.now(),
      };
      await db.db.insert(t).values(entry).onConflictDoUpdate({ target: t.key, set: entry });
    }
    return NextResponse.json({ ok: true });
  }
  if (
    typeof body?.ty !== 'string' ||
    typeof body.hb !== 'string' ||
    !['link', 'unlink'].includes(body.action)
  )
    return NextResponse.json({ error: 'İki pazaryerinden birer mağaza seçin.' }, { status: 400 });
  const db = getAppDb();
  if (db.dialect !== 'postgres')
    return NextResponse.json({ error: 'Manuel eşleşme PostgreSQL gerektirir.' }, { status: 409 });
  return db.db.transaction(
    async (tx) => {
      const sellers = postgresSchema.competitorSellers;
      // Acquire both rows in stable order. Concurrent matches must not overwrite each other.
      const accounts = await tx
        .select()
        .from(sellers)
        .where(
          or(
            and(eq(sellers.marketplaceCode, 'trendyol'), eq(sellers.sellerRef, body.ty)),
            and(eq(sellers.marketplaceCode, 'hepsiburada'), eq(sellers.sellerRef, body.hb)),
          ),
        )
        .orderBy(sellers.id)
        .for('update');
      const ty = accounts.find((row) => row.marketplaceCode === 'trendyol'),
        hb = accounts.find((row) => row.marketplaceCode === 'hepsiburada');
      if (!ty || !hb) return NextResponse.json({ error: 'Satıcı bulunamadı.' }, { status: 404 });
      const now = Date.now();
      const audit = (id: string, oldValue: string | null, newValue: string | null) =>
        tx.insert(postgresSchema.settingsAudit).values({
          id: newId(),
          entity: 'competitor_sellers',
          entityId: id,
          field: 'group',
          oldValue,
          newValue,
          changedBy: auth.actor,
          changedAt: now,
        });
      const manualOverride = async (detached: boolean) => {
        const row = {
          key: 'brand.identity.detached.' + hb.id,
          value: String(detached),
          updatedAt: now,
          updatedBy: auth.actor,
        };
        await tx
          .insert(postgresSchema.appSettings)
          .values(row)
          .onConflictDoUpdate({ target: postgresSchema.appSettings.key, set: row });
      };
      let firm = ty.groupId ?? hb.groupId;
      if (body.action === 'unlink') {
        if (!ty.groupId && !hb.groupId) {
          const directory = companyDirectory(
            (await tx.execute<import('@/lib/server/company-directory').StoreAccount>(accountQuery)).rows,
          );
          if (
            !directory
              .automaticPeers('trendyol', ty.sellerRef)
              .some((a) => a.marketplaceCode === 'hepsiburada' && a.sellerRef === hb.sellerRef)
          )
            return NextResponse.json({ error: 'Eşleşme bulunamadı.' }, { status: 409 });
          await manualOverride(true);
          await audit(hb.id, 'automatic', null);
          return NextResponse.json({ ok: true });
        }
        if (!ty.groupId || ty.groupId !== hb.groupId)
          return NextResponse.json({ error: 'Eşleşme değişti.' }, { status: 409 });
        const members = await tx
          .select({ id: sellers.id })
          .from(sellers)
          .where(eq(sellers.groupId, ty.groupId));
        if (members.length > 2)
          return NextResponse.json(
            { error: 'Firmada başka hesaplar var. Ayrılacak hesabı satıcı detayından seçin.' },
            { status: 409 },
          );
        firm = null;
      } else {
        if (ty.groupId && hb.groupId && ty.groupId !== hb.groupId)
          return NextResponse.json(
            { error: 'Hesaplar farklı firmalara bağlı. Önce satıcı detayından firma kaydını kontrol edin.' },
            { status: 409 },
          );
        if (!firm) {
          firm = newId();
          const displayName = ty.sellerName || hb.sellerName || ty.sellerRef;
          await tx
            .insert(postgresSchema.competitorSellerGroups)
            .values({ id: firm, displayName, createdAt: now, updatedAt: now });
          await audit(firm, null, displayName);
        }
      }
      await manualOverride(body.action === 'unlink');
      for (const seller of [ty, hb])
        if (seller.groupId !== firm) {
          await tx.update(sellers).set({ groupId: firm }).where(eq(sellers.id, seller.id));
          await audit(seller.id, seller.groupId, firm);
        }
      return NextResponse.json({ ok: true, groupId: firm });
    },
    { isolationLevel: 'serializable' },
  );
});
