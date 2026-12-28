export const categories = { dog: 'kopek-mamasi-x-c103620', cat: 'kedi-mamasi-x-c103588' } as const;
export type Product = { ref: string; brand: string; path: string };
export type Offer = { ref: string; name: string; official: string | null; excluded: boolean };
export type ResearchResponse = {
  product?: string;
  products?: Product[];
  offers?: Offer[];
  end?: boolean;
  error?: string;
};
export type Candidate = {
  ref: string;
  name: string;
  official: string | null;
  brands: Set<string>;
  products: Map<string, Product>;
};
export function addOffers(
  stores: Map<string, Candidate>,
  excluded: Set<string>,
  product: Product,
  offers: Offer[],
) {
  for (const offer of offers) {
    if (offer.excluded) {
      stores.delete(offer.ref);
      excluded.add(offer.ref);
      continue;
    }
    if (excluded.has(offer.ref)) continue;
    const row = stores.get(offer.ref) ?? {
      ref: offer.ref,
      name: offer.name,
      official: null,
      brands: new Set<string>(),
      products: new Map<string, Product>(),
    };
    row.official = offer.official ?? row.official;
    row.brands.add(product.brand.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleUpperCase('tr-TR'));
    row.products.set(product.ref, product);
    stores.set(offer.ref, row);
  }
}
export function candidates(stores: Map<string, Candidate>) {
  return [...stores.values()]
    .filter((s) => s.brands.size >= 2)
    .sort(
      (a, b) =>
        b.brands.size - a.brands.size ||
        b.products.size - a.products.size ||
        a.name.localeCompare(b.name, 'tr'),
    );
}
