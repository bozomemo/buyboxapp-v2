/**
 * One brand product: what the detail screen reads, edits and deletes (doc 17 §2).
 *
 * The read carries the product, its cards with the tracked product behind each, the barcode
 * suggestions, and every seller across the cards per unit (11.4) — reads the screen would
 * otherwise make in sequence, and it needs them all before it can render anything useful.
 */
import { NextResponse } from 'next/server';
import { assessBandRealism, buildUnitSellerView, scaleToCard, type RealismObservation } from '@buybox/core';
import { brandProductsRepo, trackedProductsRepo } from '@buybox/db';
import { parseBrandProductBody, type BrandProductBody } from '../route';
import { getAppDb } from '@/lib/server/db';
import { invalidBody, readJsonBody } from '@/lib/server/request-body';
import { withPermission } from '@/lib/server/auth/guard';

/** Kuruş → the `1249.90` form `parseTurkishDecimal` reads back exactly. */
function formatKurus(kurus: bigint): string {
  const whole = kurus / 100n;
  const fraction = (kurus % 100n).toString().padStart(2, '0');
  return `${whole}.${fraction}`;
}

/** How far back the band-realism note looks (brand roadmap §6.12). */
const REALISM_WINDOW_MS = 30 * 86_400_000;

async function getHandler(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const appDb = getAppDb();
  const product = await brandProductsRepo.getBrandProduct(appDb, id);
  if (!product) return NextResponse.json({ error: 'Ürün bulunamadı.' }, { status: 404 });

  const [cards, suggestions] = await Promise.all([
    brandProductsRepo.listBrandProductCardDetails(appDb, id),
    brandProductsRepo.barcodeSuggestions(appDb, id),
  ]);

  // Every seller's stored look on every linked card in the window, at the price the band judges.
  const sinceMs = Date.now() - REALISM_WINDOW_MS;
  const realismLooks: RealismObservation[] = (
    await Promise.all(
      cards.map(async (card) =>
        (await trackedProductsRepo.trackedProductObservationsSince(appDb, card.trackedProductId, sinceMs)).flatMap((o) => {
          const price = o.finalPrice ?? o.price;
          return o.status === 'ok' && price !== null && price > 0n ? [{ price, unitMultiplier: card.unitMultiplier }] : [];
        }),
      ),
    )
  ).flat();
  const realism = assessBandRealism(product, realismLooks);

  // _Satıcılar (birim başına)_ (doc 17 §2.2): each card's latest stored look, judged and scaled in
  // `packages/core`. A change-only archive, so the latest stored look is the current offer set.
  const latest = await trackedProductsRepo.latestTrackedProductObservationsFor(
    appDb,
    cards.map((card) => card.trackedProductId),
  );
  const sellerView = buildUnitSellerView(
    product,
    cards.map((card) => ({
      trackedProductId: card.trackedProductId,
      marketplaceCode: card.marketplaceCode,
      unitMultiplier: card.unitMultiplier,
      offers: latest.get(card.trackedProductId) ?? [],
    })),
  );

  const upperBound = product.maxPrice ?? product.referencePrice;
  return NextResponse.json({
    /** Brand roadmap §6.12: is the band anywhere near the market over the last 30 days? */
    realism: {
      kind: realism.kind,
      looks: realism.looks,
      medianUnitPrice: realism.medianUnitPrice?.toString() ?? null,
      windowDays: REALISM_WINDOW_MS / 86_400_000,
    },
    product: {
      id: product.id,
      name: product.name,
      referencePrice: product.referencePrice.toString(),
      minPrice: product.minPrice?.toString() ?? null,
      maxPrice: product.maxPrice?.toString() ?? null,
      upperBound: upperBound.toString(),
      upperBoundIsReferencePrice: product.maxPrice === null,
      barcode: product.barcode,
      unitPrice: product.unitPrice?.toString() ?? null,
      desi: product.desi,
      source: product.source,
      referencePriceSource: product.referencePriceSource,
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
    },
    cards: cards.map((card) => ({
      id: card.id,
      trackedProductId: card.trackedProductId,
      marketplaceCode: card.marketplaceCode,
      label: card.label,
      productRef: card.productRef,
      productUrl: card.productUrl,
      unitMultiplier: card.unitMultiplier,
      isPrimary: card.isPrimary,
      linkSource: card.linkSource,
      linkedAt: card.linkedAt,
      isActive: card.isActive,
      barcode: card.barcode,
      lastScrapedAt: card.lastScrapedAt,
      hasSellers: card.hasSellers,
      // The card-level band: per-unit thresholds times this card's multiplier (doc 17 §2.2).
      // Computed here so the screen never divides a price to compare it.
      cardReferencePrice: scaleToCard(product.referencePrice, card.unitMultiplier).toString(),
      cardMinPrice:
        product.minPrice === null ? null : scaleToCard(product.minPrice, card.unitMultiplier).toString(),
      cardUpperBound: scaleToCard(upperBound, card.unitMultiplier).toString(),
    })),
    suggestions,
    sellerView: {
      rows: sellerView.rows.map((row) => ({
        trackedProductId: row.trackedProductId,
        marketplaceCode: row.marketplaceCode,
        unitMultiplier: row.unitMultiplier,
        sellerKey: row.sellerKey,
        sellerName: row.sellerName,
        isBuybox: row.isBuybox,
        cardPrice: row.cardPrice.toString(),
        priceSource: row.priceSource,
        unitPrice: row.unitPriceForDisplay.toString(),
        units: row.units,
        status: row.status,
        basis: row.basis,
      })),
      sellers: sellerView.sellers.map((s) => ({
        sellerKey: s.sellerKey,
        marketplaceCode: s.marketplaceCode,
        sellerName: s.sellerName,
        offerCount: s.offerCount,
        units: s.unitsKnown ? s.units : null,
        unitsPartial: s.unitsPartial,
        holdsBuybox: s.holdsBuybox,
        belowMin: s.belowMin,
        aboveMax: s.aboveMax,
      })),
      /** Cards whose last look could not be read or never happened: an empty table is not "nobody". */
      unreadCardIds: [...sellerView.cards].filter(([, state]) => state === 'unread').map(([cardId]) => cardId),
    },
  });
}

async function patchHandler(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const appDb = getAppDb();
  const existing = await brandProductsRepo.getBrandProduct(appDb, id);
  if (!existing) {
    return NextResponse.json({ error: 'Ürün bulunamadı.' }, { status: 404 });
  }
  const body = await readJsonBody<BrandProductBody>(request);
  if (body === null) return invalidBody();
  // A field the request leaves out keeps its stored value; only a field sent empty is cleared.
  // The edit form sends no `referencePriceSource`, and reading "absent" as "clear" erased the
  // PSF's source on every save from the screen (measured 2026-09-25).
  const kept = (amount: bigint | null) => (amount === null ? null : formatKurus(amount));
  const parsed = parseBrandProductBody(
    {
      name: body.name !== undefined ? body.name : existing.name,
      referencePrice:
        body.referencePrice !== undefined ? body.referencePrice : formatKurus(existing.referencePrice),
      minPrice: body.minPrice !== undefined ? body.minPrice : kept(existing.minPrice),
      maxPrice: body.maxPrice !== undefined ? body.maxPrice : kept(existing.maxPrice),
      barcode: body.barcode !== undefined ? body.barcode : existing.barcode,
      referencePriceSource:
        body.referencePriceSource !== undefined ? body.referencePriceSource : existing.referencePriceSource,
      // Passed through as sent: `undefined` reaches the repository as "keep", which needs no
      // round-trip through the stored value the way the band fields above do.
      unitPrice: body.unitPrice,
      desi: body.desi,
    },
    existing.barcode,
  );
  if (typeof parsed === 'string') return NextResponse.json({ error: parsed }, { status: 400 });

  await brandProductsRepo.updateBrandProduct(appDb, id, parsed.fields, Date.now());
  return NextResponse.json({ ok: true, warnings: parsed.warnings });
}

/**
 * Deletes the product. Its links go with it (cascade) and the cards stay tracked — deleting a
 * product of your own says nothing about whether the marketplace pages should still be watched.
 */
async function deleteHandler(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await brandProductsRepo.deleteBrandProduct(getAppDb(), id);
  return NextResponse.json({ ok: true });
}

export const GET = withPermission('view', getHandler);
export const PATCH = withPermission('catalogue.manage', patchHandler);
export const DELETE = withPermission('catalogue.manage', deleteHandler);
