import { brandProductsRepo, trackedProductsRepo } from '@buybox/db';
import { getAppDb } from '@/lib/server/db';
import { formatMoney } from '@/lib/format';
import { hepsiburadaStock } from '@/lib/server/hepsiburada-stock';
import { cardReport } from './card-report';

const markets = { hepsiburada: 'Hepsiburada', trendyol: 'Trendyol' };
type Product = Awaited<ReturnType<typeof brandProductsRepo.queryBrandProducts>>['rows'][number];

function money(price: string | null | undefined) {
  return price == null ? '—' : formatMoney(BigInt(price));
}
function deviation(
  history: Awaited<ReturnType<typeof trackedProductsRepo.trackedProductObservationsSince>>,
  until: number,
  currentPrice: string | null | undefined,
  useFinalPrice = true,
) {
  let sum = 0n;
  let count = 0;
  for (const look of history) {
    const price = useFinalPrice ? (look.finalPrice ?? look.price) : look.price;
    if (
      look.observedAt <= until &&
      look.status === 'ok' &&
      look.rank === 1 &&
      look.offeredStock !== 0 &&
      price != null &&
      price > 0n
    ) {
      sum += price;
      count++;
    }
  }

  const current = Number(currentPrice);
  const average = count ? Number(sum) / count : null;
  return current > 0 && average !== null ? (current - average) / average : null;
}
export async function productRow(product: Product, since: number, until: number) {
  const db = getAppDb();
  const cards = await brandProductsRepo.listBrandProductCardDetails(db, product.id);
  const lines = await Promise.all(
    cards.map(async (card) => {
      const [tracked, history] = await Promise.all([
        trackedProductsRepo.getTrackedProduct(db, card.trackedProductId),
        trackedProductsRepo.trackedProductObservationsSince(db, card.trackedProductId, since, until),
      ]);
      return {
        card,
        tracked,
        history,
        brand: tracked?.brandName || undefined,
        category: tracked?.categoryName || undefined,
      };
    }),
  );
  const report = await cardReport(
    db,
    lines.flatMap((l) => (l.tracked ? [l.tracked] : [])),
  );
  const details = new Map(report.map((r) => [r.id, r]));
  const brand = lines.find((l) => l.brand)?.brand;
  const category = lines.find((l) => l.category)?.category;
  const channels = [...new Set([...Object.keys(markets), ...cards.map((c) => c.marketplaceCode)])];
  const lanes = channels.flatMap<{ channel: string; line: (typeof lines)[number] | undefined }>((channel) => {
    const matches = lines.filter((l) => l.card.marketplaceCode === channel);
    return matches.length ? matches.map((line) => ({ channel, line })) : [{ channel, line: undefined }];
  });
  return {
    unlinked: false,
    stock: await hepsiburadaStock(db, cards),
    id: product.id,
    name: product.name,
    barcode: product.barcode,
    // Tracked cards do not yet store an image URL. Use the grid's missing-photo state.
    image: undefined as string | undefined,
    brand,
    category,
    unitPriceKurus: product.unitPrice?.toString() ?? null,
    referencePriceKurus: product.referencePrice.toString() as string | null,
    unitPrice: product.unitPrice == null ? '—' : formatMoney(product.unitPrice),
    referencePrice: formatMoney(product.referencePrice),
    lanes: lanes.map(({ channel, line }) => {
      const detail = line && details.get(line.card.trackedProductId);
      return {
        deviation: line ? deviation(line.history, until, detail?.buyboxPrice) : null,
        market: markets[channel as keyof typeof markets] ?? channel,
        id: line?.card.id ?? channel,
        price: money(detail?.buyboxPrice),
        detail,
        multiplier: line?.card.unitMultiplier ?? 1,
        trackedId: line?.card.trackedProductId,
        ref: line?.card.productRef,
      };
    }),
  };
}
export type ListingRow = Awaited<ReturnType<typeof productRow>>;

export async function favouriteRows(
  cards: trackedProductsRepo.TrackedProductListRow[],
  since: number,
  until: number,
): Promise<ListingRow[]> {
  const db = getAppDb();
  const report = await cardReport(db, cards);
  return Promise.all(
    cards.map(async (card, i) => {
      const detail = report[i]!;
      const history = await trackedProductsRepo.trackedProductObservationsSince(db, card.id, since, until);
      return {
        id: 'favourite:' + card.id,
        unlinked: true,
        stock: null,
        name: detail.label || card.productRef,
        barcode: card.barcode ?? null,
        image: undefined,
        brand: card.brandName || undefined,
        category: card.categoryName || undefined,
        unitPriceKurus: null,
        referencePriceKurus: null,
        unitPrice: '—',
        referencePrice: '—',
        lanes: [
          {
            id: card.id,
            trackedId: card.id,
            ref: card.productRef,
            market: markets[card.marketplaceCode as keyof typeof markets] ?? card.marketplaceCode,
            detail,
            price: money(detail.buyboxPrice),
            multiplier: 1,
            // Unlinked cards report the shelf price in cardReport. Compare like with like.
            deviation: deviation(history, until, detail.buyboxPrice, false),
          },
        ],
      };
    }),
  );
}
