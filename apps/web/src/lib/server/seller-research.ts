import {
  extractSearchResultProps,
  extractSharedProps,
  normalizeTrendyolBrandCataloguePage,
  normalizeTrendyolPage,
  normalizeTrendyolSellerIdentity,
} from '@buybox/adapters';
import { categories, type Offer, type Product } from '../seller-research';
import type { StoreAccount } from './company-directory';
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
const title = (s: string | null) =>
  s?.trim().normalize('NFC').replace(/\s+/gu, ' ').toLocaleUpperCase('tr-TR');
const id = /^\d{1,18}$/;
export function productPath(path: unknown, ref: string) {
  if (
    typeof path !== 'string' ||
    !id.test(ref) ||
    !/^\/[a-z0-9-]+\/[a-z0-9-]+-p-\d+$/i.test(path) ||
    !path.endsWith('-p-' + ref)
  )
    return null;
  return path;
}
export function researchProducts(html: string, category: keyof typeof categories, offline = false) {
  const state = extractSearchResultProps(html);
  const data = obj(obj(state).data);
  if (!Array.isArray(data.products)) throw Error();
  // Modern category pages carry the parent in the query and a leaf on each card.
  const parent = categories[category].split('-x-c')[1] ?? '';
  const filters = obj(obj(data.search).resolvedQuery).filters;
  const roots = Array.isArray(filters)
    ? filters
        .map(obj)
        .filter((f) => f.filterKey === 'WebCategory' || f.filterField === 'webCategoryIds')
        .flatMap((f) => (Array.isArray(f.values) ? f.values.map(String) : []))
    : [];
  if (roots.length && !roots.includes(parent)) throw Error();
  const cards = data.products.map((raw) => {
    const card = obj(raw);
    return { ...card, brand: card.brand ?? obj(card.title).brand };
  });
  const page = normalizeTrendyolBrandCataloguePage({ ...obj(state), data: { ...data, products: cards } });
  const products = new Map<string, Product>();
  for (const card of page.products) {
    const ref = card.productRef,
      brand = card.brandName?.trim();
    if (!brand || !id.test(ref)) continue;
    const leaf = card.categoryRef;
    const knownChild = leaf === (category === 'cat' ? '1030' : '1031');
    if (leaf === (category === 'cat' ? '1031' : '1030')) continue;
    if (!roots.length && (leaf || offline) && leaf !== parent && !knownChild) continue;
    const raw = card.url?.split('?')[0]?.replace(/^https:\/\/www\.trendyol\.com/, '');
    products.set(ref, { ref, brand, path: productPath(raw, ref) ?? '/marka/urun-p-' + ref });
  }
  if (!products.size && page.products.length) throw Error();
  return { products: [...products.values()], end: !page.products.length };
}
export function researchOffers(
  html: string,
  product: string,
  known: StoreAccount[],
  requested?: string,
  offline = false,
) {
  const state = extractSharedProps(html);
  const p = obj(obj(state).product);
  const ref = p.id ?? p.contentId;
  if ((offline || ref != null) && String(ref) !== product) throw Error();
  const blocked = new Set(known.filter((a) => a.marketplaceCode === 'trendyol').map((a) => a.sellerRef));
  const offers = new Map<string, Offer>();
  for (const row of normalizeTrendyolPage(state).offers) {
    const code = row.sellerRef;
    if (
      !code ||
      !id.test(code) ||
      row.offeredStock === 0 ||
      offers.has(code) ||
      (requested && code !== requested)
    )
      continue;
    let official: string | null = null,
      excluded = blocked.has(code);
    if (!excluded && String(obj(obj(p.merchantListing).merchant).id) === code) {
      const { identity } = normalizeTrendyolSellerIdentity(state, code);
      const name = identity.officialName?.trim();
      if (name && !name.includes('*')) official = name;
      const tax = identity.taxNumber?.trim();
      excluded = known.some((a) =>
        Boolean(
          (tax && /^\d{10}$/.test(tax) && (a.storedTax === tax || a.resolvedTax === tax)) ||
          (official && title(official) === title(a.officialName)),
        ),
      );
    }
    offers.set(code, { ref: code, name: row.sellerName || code, official, excluded });
  }
  return { offers: [...offers.values()] };
}
