import { brandProductsRepo, trackedProductsRepo } from '@buybox/db';
import { getAppDb } from '@/lib/server/db';
import { formatMoney } from '@/lib/format';
import { hepsiburadaStock } from '@/lib/server/hepsiburada-stock';
import { cardReport } from './card-report';
import catalogue from './catalogue.json';
const markets = { hepsiburada: 'Hepsiburada', trendyol: 'Trendyol' };
type Metadata = { brand: string; category: string; image: string };
const metadata: Record<string, Metadata> = catalogue;
type Product = Awaited<ReturnType<typeof brandProductsRepo.queryBrandProducts>>['rows'][number];

function money(price: string | null | undefined) {
  return price == null ? '—' : formatMoney(BigInt(price));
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
      let sum = 0n;
      let count = 0;
      for (const look of history) {
        const price = look.finalPrice ?? look.price;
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
      const meta = metadata[card.marketplaceCode + '/' + card.productRef];
      return {
        card,
        tracked,
        sum,
        count,
        brand: tracked?.brandName || meta?.brand,
        category: tracked?.categoryName || meta?.category,
        image: meta?.image,
      };
    }),
  );
  const report = await cardReport(
    db,
    lines.flatMap((l) => (l.tracked ? [l.tracked] : [])),
  );
  const details = new Map(report.map((r) => [r.id, r]));
  const image = lines.find((l) => l.image)?.image;
  const brand = lines.find((l) => l.brand)?.brand;
  const category = lines.find((l) => l.category)?.category;
  const channels = [...new Set([...Object.keys(markets), ...cards.map((c) => c.marketplaceCode)])];
  const lanes = channels.flatMap<{ channel: string; line: (typeof lines)[number] | undefined }>((channel) => {
    const matches = lines.filter((l) => l.card.marketplaceCode === channel);
    return matches.length ? matches.map((line) => ({ channel, line })) : [{ channel, line: undefined }];
  });
  return {
    stock: await hepsiburadaStock(db, cards),
    id: product.id,
    name: product.name,
    barcode: product.barcode,
    image,
    brand,
    category,
    unitPrice: product.unitPrice == null ? '—' : formatMoney(product.unitPrice),
    referencePrice: formatMoney(product.referencePrice),
    lanes: lanes.map(({ channel, line }) => {
      const detail = line && details.get(line.card.trackedProductId);
      const current = Number(detail?.buyboxPrice);
      const average = line && line.count > 0 ? Number(line.sum) / line.count : null;
      return {
        deviation: current > 0 && average !== null ? (current - average) / average : null,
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
