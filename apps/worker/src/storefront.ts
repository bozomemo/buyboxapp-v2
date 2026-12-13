import { chromium } from 'playwright';
import { competitorSellersRepo, postgresSchema, type AppDatabase } from '@buybox/db';
import type { ISellerIdentitySource } from '@buybox/adapters';
import { eq } from 'drizzle-orm';
import { createHbProfileReader } from './hb-public-profile.js';

async function saveProfile(
  db: AppDatabase,
  market: string,
  ref: string,
  logo: string | null,
  mersis: string | null,
) {
  if (db.dialect !== 'postgres' || (!logo && !mersis)) return;
  const t = postgresSchema.appSettings;
  const key = 'brand.storefront.' + market + '::' + ref;
  const [prev] = await db.db.select({ value: t.value }).from(t).where(eq(t.key, key));
  const original = prev ? JSON.parse(prev.value) : {};
  const entry = {
    key,
    value: JSON.stringify({ logo: logo ?? original.logo ?? null, mersis: mersis ?? original.mersis ?? null }),
    updatedBy: 'storefront',
    updatedAt: Date.now(),
  };
  if (prev?.value !== entry.value)
    await db.db.insert(t).values(entry).onConflictDoUpdate({ target: t.key, set: entry });
}
export function slug(name: string) {
  return name
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
export function storefrontSource(
  db: AppDatabase,
  market: 'hepsiburada' | 'trendyol',
  original?: ISellerIdentitySource,
): ISellerIdentitySource {
  // Resolve HB by the merchant ID from the offer, even when a store name happens to match.
  const publicProfile = market === 'hepsiburada' ? createHbProfileReader() : null;
  return {
    code: market,
    async resolveSellerIdentity(product, ref) {
      const seller = await competitorSellersRepo.getCompetitorSeller(db, market, ref);
      if (!seller) throw Error('Yerel satıcı bulunamadı.');
      const name = slug(seller.sellerName);
      if (publicProfile) {
        const { snapshot, logo, mersis } = await publicProfile(product.contentId, ref, seller.sellerName, name);
        await saveProfile(db, market, ref, logo, mersis);
        return snapshot;
      }
      if (!name || !/^[A-Za-z0-9_-]+$/.test(ref)) throw Error('Mağaza adresi doğrulanamadı.');
      if (!original) throw Error('Trendyol kimlik kaynağı bulunamadı.');
      const url = 'https://www.trendyol.com/magaza/' + name + '-m-' + encodeURIComponent(ref);
      const snapshot = await original.resolveSellerIdentity(product, ref);
      let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
      try {
        browser = await chromium.launch({ headless: true });
        const page = await browser.newPage({ locale: 'tr-TR', serviceWorkers: 'block' });
        const expected = new URL(url);
        await page.context().route('**/*', (route) => {
          const req = route.request(),
            target = new URL(req.url());
          const trusted =
            target.protocol === 'https:' &&
            !target.username &&
            !target.password &&
            !target.port &&
            target.origin === expected.origin;
          const navigationOk =
            !req.isNavigationRequest() ||
            (target.origin === expected.origin && target.pathname.replace(/\/$/, '') === expected.pathname);
          return trusted &&
            navigationOk &&
            req.method() === 'GET' &&
            !['image', 'media', 'font'].includes(req.resourceType())
            ? route.continue()
            : route.abort('blockedbyclient');
        });
        const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
        if (!response?.ok()) throw Error('Mağaza profili HTTP ' + response?.status());
        const heading = page.getByRole('heading', { level: 1 }).first();
        await heading.waitFor({ timeout: 8000 });
        if (slug(await heading.innerText()) !== name) throw Error('Mağaza adı eşleşmedi.');
        const img = page.locator('img[alt="logo"]').first();
        const logo = await img.getAttribute('src', { timeout: 5000 }).catch(() => null);
        const logoUrl = logo ? new URL(logo, url) : null;
        const safeLogo =
          logoUrl?.protocol === 'https:' &&
          logoUrl.hostname.endsWith('.dsmcdn.com')
            ? logoUrl.href
            : null;
        if (!new URL(page.url()).pathname.endsWith('-m-' + ref)) throw Error('Mağaza kodu eşleşmedi.');
        await saveProfile(db, market, ref, safeLogo, null);
      } catch {
        // The optional logo must never invalidate an identity returned by the original source.
      } finally {
        await browser?.close().catch(() => undefined);
      }
      return snapshot;
    },
    async close() {
      await original?.close?.();
    },
  };
}
