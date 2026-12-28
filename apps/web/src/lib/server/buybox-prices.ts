import { estimateSellerProfit, tariffProductKey } from '@buybox/core';
import { commissionTariffsRepo, type AppDatabase } from '@buybox/db';
import { readSellerProfitSettings } from './seller-profit-settings';

type Input = {
  id: string;
  market: string;
  name: string;
  seller: string | null;
  price: string | null;
  effective: string | null;
  barcode: string | null;
  unitPrice: string | null;
  desi: number | null;
  multiplier: number | null;
  psf: string | null;
  tolerance: string | null;
};
export function psfStatus(
  reference: string | null,
  price: string | null,
  custom: string | null,
  standard: number,
) {
  const value = Number(custom?.trim() || NaN);
  const override = value >= 0 && value <= 100;
  const threshold = override ? value : standard;
  if (!price || !reference || BigInt(reference) <= 0n || BigInt(price) <= 0n) return null;
  const discount = (Number(BigInt(reference) - BigInt(price)) * 100) / Number(reference);
  return { threshold, override, discount, alarm: discount > threshold };
}

export async function priceReports(db: AppDatabase, items: Input[], standard: number, at: number) {
  const key = (p: Input) => (p.market === 'trendyol' ? tariffProductKey(p.barcode) : null);
  const [tariffs, settings] = await Promise.all([
    commissionTariffsRepo.currentTariffs(
      db,
      'trendyol',
      [...new Set(items.map(key).filter((x) => x != null))],
      at,
    ),
    readSellerProfitSettings(db),
  ]);
  const rows = items.map((p) => {
    const price = p.price;
    const effective = price ? (p.effective ?? price) : null;
    const psf = psfStatus(p.psf, effective, p.tolerance, standard);
    const barcode = key(p);
    const result =
      price && p.multiplier
        ? estimateSellerProfit({
            price: BigInt(price),
            unitPrice: p.unitPrice ? BigInt(p.unitPrice) : null,
            desi: p.desi,
            unitMultiplier: p.multiplier,
            tiers: barcode === null ? null : (tariffs.get(barcode) ?? null),
            settings,
          })
        : null;
    const profit = result?.ok ? result.estimate.profit : null;
    return {
      id: p.id,
      market: p.market,
      name: p.name,
      seller: p.seller,
      price,
      effective,
      reference: p.psf,
      psf,
      cost: result?.ok ? result.estimate.cost.toString() : null,
      expenses:
        result?.ok && price
          ? (BigInt(price) - result.estimate.profit - result.estimate.cost).toString()
          : null,
      loss: profit !== null && profit < 0n ? profit.toString() : null,
    };
  });
  return {
    standard,
    missingCost: rows.filter((r) => r.cost === null).length,
    missingPsf: rows.filter((r) => !r.psf).length,
    rows: rows.filter((r) => r.loss !== null || r.psf?.alarm),
  };
}
