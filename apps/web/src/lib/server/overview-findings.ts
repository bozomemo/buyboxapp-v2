import {
  deriveAuditFindings,
  type AuditSellerFacts,
  type AuditThresholds,
  type SellerPolicyRule,
  type AuditReferenceViolation,
} from '@buybox/core';

export type AuditCard = {
  id: string;
  name: string;
  market: string;
  brand: string;
  brandId: string | null;
  groupId: string | null;
  categoryRef: string | null;
  categoryName: string | null;
  viaBrandRef: boolean;
  viaSearchTerm: boolean;
  brandRefSearched: boolean;
  psf: string | null;
  multiplier: number | null;
  tolerance: string | null;
};

// One row per card and store. Window aggregates are computed before grouping so
// a seller is compared only with offers from the very same marketplace look.
export type OfferFacts = {
  product: string;
  ref: string;
  name: string | null;
  first: number;
  last: number;
  count: number;
  cheapest: number;
  deviation: number;
  lowest: string;
  lowestAt: number;
  below: number;
  lastBelow: number | null;
};

type Verdict = AuditSellerFacts['verdict'];
type Seller = { market: string; ref: string; name: string };
type Finding = {
  id: string;
  brand: string;
  brandId: string | null;
  market: string;
  kind: string;
  basis: string;
  since: number;
  product: string | null;
  ref: string | null;
  label: string;
  seller: string | null;
};
type Cut = {
  product: string;
  ref: string;
  price: string;
  at: number;
  store: Seller;
  pct: number;
  threshold: number;
};

function tolerance(card: AuditCard) {
  const value = Number(card.tolerance?.trim() || NaN);
  return value >= 0 && value <= 100 ? value : undefined;
}

function sellerFacts(
  store: Seller,
  verdict: Verdict,
  offers: OfferFacts[],
  cards: Map<string, AuditCard>,
): AuditSellerFacts {
  let observationCount = 0,
    cheapestCount = 0,
    weighted = 0;
  let worst = offers[0]!,
    firstSeenAt = worst.first,
    lastSeenAt = worst.last;
  for (const row of offers) {
    observationCount += row.count;
    cheapestCount += row.cheapest;
    weighted += row.deviation * row.count;
    if (row.deviation < worst.deviation) worst = row;
    firstSeenAt = Math.min(firstSeenAt, row.first);
    lastSeenAt = Math.max(lastSeenAt, row.last);
  }
  const rest = observationCount - worst.count;
  return {
    marketplaceCode: store.market,
    sellerRef: store.ref,
    sellerName: store.name,
    verdict,
    productCount: offers.length,
    observationCount,
    cheapestCount,
    firstSeenAt,
    lastSeenAt,
    avgDeviationPct: weighted / observationCount,
    worstProduct: {
      trackedProductId: worst.product,
      label: cards.get(worst.product)!.name,
      deviationPct: worst.deviation,
    },
    avgDeviationPctExcludingWorst: rest ? (weighted - worst.deviation * worst.count) / rest : null,
  };
}

// The background audit has its own rolling window and delivery state. Reuse its
// rules on this read-only snapshot, without opening/resolving persistent findings.
export function periodFindings(
  cards: Map<string, AuditCard>,
  facts: OfferFacts[],
  thresholds: AuditThresholds,
  end: number,
  policy: SellerPolicyRule[],
  verdict: (card: AuditCard, ref: string) => Verdict,
  seller: (market: string, ref: string) => Seller,
) {
  const groups = new Map<string, { cards: AuditCard[]; offers: Map<string, OfferFacts[]> }>();
  const groupKey = (card: AuditCard) => JSON.stringify([card.market, card.brandId, card.brand]);
  for (const card of cards.values()) {
    const key = groupKey(card);
    let group = groups.get(key);
    if (!group) {
      group = { cards: [], offers: new Map() };
      groups.set(key, group);
    }
    group.cards.push(card);
  }
  for (const fact of facts) {
    const group = groups.get(groupKey(cards.get(fact.product)!))!;
    const rows = group.offers.get(fact.ref) ?? [];
    rows.push(fact);
    group.offers.set(fact.ref, rows);
  }
  const findings: Finding[] = [],
    cuts: Cut[] = [];
  for (const group of groups.values()) {
    const first = group.cards[0]!,
      { brand, brandId, market } = first;
    const categoryProductCounts = new Map<string, number>();
    const products = group.cards.map((c) => {
      if (c.categoryRef)
        categoryProductCounts.set(c.categoryRef, (categoryProductCounts.get(c.categoryRef) ?? 0) + 1);
      return {
        trackedProductId: c.id,
        label: c.name,
        categoryRef: c.categoryRef,
        categoryName: c.categoryName,
        viaSearchTerm: c.viaSearchTerm,
        viaBrandRef: c.viaBrandRef,
      };
    });
    const sellers: AuditSellerFacts[] = [],
      referenceViolations: AuditReferenceViolation[] = [];
    const evidence = new Map<string, OfferFacts>();
    const byRef = new Map<string, AuditSellerFacts>();
    let watchStartedAt: number | null = null;
    for (const [ref, rows] of group.offers) {
      const store = seller(market, ref);
      if (store.name === ref && rows[0]?.name) store.name = rows[0].name;
      const item = sellerFacts(store, verdict(first, ref), rows, cards);
      sellers.push(item);
      byRef.set(ref, item);
      watchStartedAt = Math.min(watchStartedAt ?? end, item.firstSeenAt);
      for (const row of rows) {
        const card = cards.get(row.product)!;
        if (!card.psf || !card.multiplier || !row.below || row.lastBelow === null) continue;
        referenceViolations.push({
          marketplaceCode: market,
          sellerRef: ref,
          sellerName: item.sellerName,
          trackedProductId: card.id,
          productLabel: card.name,
          tolerance: tolerance(card),
          unitReferencePrice: BigInt(card.psf) / BigInt(card.multiplier),
          unitMultiplier: card.multiplier,
          lowestPrice: BigInt(row.lowest),
          looksBelow: row.below,
          lastBelowAt: row.lastBelow,
        });
        evidence.set(JSON.stringify([card.id, ref]), row);
      }
    }
    const derived = deriveAuditFindings({
      thresholds,
      products,
      categoryProductCounts,
      totalProductCount: products.length,
      sellers,
      referenceViolations,
      nowMs: end,
      watchStartedAt,
      brandRefSearched: first.brandRefSearched,
      hasAuthorisedList:
        !!brandId &&
        policy.some(
          (r) =>
            r.status === 'authorised' &&
            r.watchedBrandGroupId === first.groupId &&
            (!r.watchedBrandId || r.watchedBrandId === brandId),
        ),
    });
    for (const finding of derived) {
      const subject = finding.subject;
      const product = subject.kind === 'product' ? subject.trackedProductId : null;
      const ref =
        subject.kind === 'seller' ? subject.sellerRef : 'sellerRef' in finding ? finding.sellerRef : null;
      const account = ref ? byRef.get(ref) : undefined;
      let since = account?.lastSeenAt ?? end;
      if (finding.kind === 'belowReferencePrice') {
        const row = evidence.get(JSON.stringify([finding.trackedProductId, finding.sellerRef]))!;
        const card = cards.get(row.product)!;
        since = row.lowestAt;
        cuts.push({
          product: row.product,
          ref: row.ref,
          price: row.lowest,
          at: since,
          store: { market, ref: row.ref, name: finding.sellerName },
          pct: finding.shortfallPct,
          threshold: tolerance(card) ?? thresholds.referenceBelowPct,
        });
      }
      findings.push({
        id: JSON.stringify([groupKey(first), finding.id]),
        kind: finding.kind,
        basis: finding.basis,
        market,
        brand,
        brandId,
        product,
        ref,
        since,
        label: subject.kind === 'product' ? subject.label : subject.name,
        seller: account?.sellerName ?? null,
      });
    }
  }
  cuts.sort((a, b) => b.pct - a.pct || b.at - a.at);
  return { findings, cuts };
}
