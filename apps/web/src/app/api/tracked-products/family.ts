import { extractMoriaProductListState } from '@buybox/adapters';
import { z } from 'zod';

type Candidate = { sku: string; label: string; url: string };
const cardSchema = z.object({
  productId: z.string(),
  hasVariant: z.boolean().nullish(),
  variantList: z.array(z.object({ sku: z.string(), name: z.string().nullish() })).nullish(),
});
type Card = z.infer<typeof cardSchema>;

export function familyChoices(
  link: string,
  parent: string,
  cards: Card[],
  local: { productRef: string; label: string | null }[],
) {
  const choices = new Map<string, Candidate>();
  const slug = familySlug(link);
  function add(sku?: string, name?: string | null) {
    if (!sku || !/^[a-z0-9]+$/i.test(sku)) return;
    const url = 'https://www.hepsiburada.com/' + (slug || 'urun') + '-p-' + sku;
    choices.set(sku, { sku, label: name?.trim() || choices.get(sku)?.label || sku, url });
  }
  for (const row of local) add(row.productRef, row.label);
  const matched = cards.filter((card) => card.productId === parent);
  for (const card of matched) for (const variant of card.variantList ?? []) add(variant.sku, variant.name);
  const confirmedSingle =
    matched.length > 0 &&
    matched.every(
      (card) =>
        card.hasVariant === false &&
        card.variantList?.length === 1 &&
        choices.has(card.variantList[0]?.sku ?? ''),
    ) &&
    choices.size === 1;
  return { choices: Array.from(choices.values()), confirmedSingle };
}

function familySlug(link: string) {
  const path = link.split(/[?#]/)[0] ?? '';
  return (path.split('/').filter(Boolean).at(-1) ?? '')
    .replace(/-pm-[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9-]/gi, '')
    .slice(0, 250);
}

export async function publicFamilyCards(link: string, parent: string): Promise<Card[]> {
  const slug = familySlug(link).replace(/-/g, ' ').trim();
  for (const term of new Set([slug || parent, parent])) {
    const url = new URL('https://www.hepsiburada.com/ara');
    url.searchParams.set('q', term);
    const res = await fetch(url, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error('Catalogue unavailable');
    const state = z
      .object({ data: z.object({ products: z.array(z.unknown()) }) })
      .parse(extractMoriaProductListState(await res.text()));
    const matched = state.data.products.flatMap((item) => {
      const result = cardSchema.safeParse(item);
      return result.success && result.data.productId === parent ? [result.data] : [];
    });
    if (matched.some((card) => card.variantList?.length)) return matched;
  }
  return [];
}
