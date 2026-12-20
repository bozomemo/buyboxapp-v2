// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  configRepo,
  createDb,
  newId,
  runMigrations,
  trackedProductsRepo,
  watchedBrandsRepo,
  type AppDatabase,
} from '@buybox/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { routeContext, signIn, withCookie } from '@/lib/server/auth/test-auth';
import { POST } from './route';
import { DELETE, PATCH } from './[id]/route';
import { GET } from './route';
import { GET as suggestions, POST as preview } from '../tracked-products/prune-suggestion/route';
import { PATCH as updateProducts } from '../tracked-products/route';

/**
 * Adding and editing a watched brand, on the three mistakes a 2026-09-25 run found: a Hepsiburada
 * brand saved with only a brand id (never sweepable), and a missing group or unknown marketplace
 * reported as "a brand with this name already exists".
 */
let dir: string;
let appDb: AppDatabase;
let groupId: string;
const savedEnv = { ...process.env };

/** Signed in as a Yönetici: these tests are about the route, the guard has its own (doc 18 §7.2). */
let cookie: string;
const authedRequest = (input: string, init?: RequestInit): Request => withCookie(new Request(input, init), cookie);

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'buybox-watched-brands-'));
  const dbFile = path.join(dir, 'test.db');
  process.env.DATABASE_URL = `file:${dbFile}`;
  process.env.SECRET_STORE_KEY = 'test-key';
  process.env.SECRET_STORE_PATH = path.join(dir, 'secrets.enc.json');
  const migrating = createDb(`file:${dbFile}`, 'sqlite');
  await runMigrations(migrating);
  migrating.close();
  appDb = createDb(`file:${dbFile}`, 'sqlite');
  cookie = await signIn(appDb);
  for (const code of ['trendyol', 'hepsiburada']) {
    await configRepo.upsertMarketplace(appDb, {
      code,
      displayName: code,
      enabled: true,
      merchantRef: null,
      createdAt: 0,
      updatedAt: 0,
    });
  }
  groupId = newId();
  await watchedBrandsRepo.createWatchedBrandGroup(appDb, { id: groupId, name: 'Grup', note: null, createdAt: 0, updatedAt: 0 });
});

afterEach(() => {
  appDb.close();
  globalThis.__buyboxAppDb?.close();
  globalThis.__buyboxAppDb = undefined;
  globalThis.__buyboxAppDbUrl = undefined;
  process.env = { ...savedEnv };
  rmSync(dir, { recursive: true, force: true });
});

async function add(body: Record<string, unknown>) {
  const res = await POST(authedRequest('http://x', { method: 'POST', body: JSON.stringify({ groupId, ...body }) }), routeContext());
  return { status: res.status, body: (await res.json()) as { error?: string; id?: string } };
}

describe('POST /api/watched-brands', () => {
  it('refuses a Hepsiburada brand with a brand id but no search term', async () => {
    const res = await add({ marketplaceCode: 'hepsiburada', label: 'Orijen', brandRef: '123' });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('arama terimi');
  });

  it('names a missing group and an unknown marketplace instead of calling them duplicates', async () => {
    const noGroup = await add({ groupId: 'nope', marketplaceCode: 'trendyol', label: 'A', searchTerm: 'a' });
    expect(noGroup).toMatchObject({ status: 400, body: { error: 'Marka grubu bulunamadı.' } });

    const noMarketplace = await add({ marketplaceCode: 'amazon', label: 'A', searchTerm: 'a' });
    expect(noMarketplace.status).toBe(400);
    expect(noMarketplace.body.error).toContain('tanımlı değil');
  });

  it('still answers a real duplicate with 409', async () => {
    expect((await add({ marketplaceCode: 'trendyol', label: 'Orijen', searchTerm: 'orijen' })).status).toBe(200);
    expect((await add({ marketplaceCode: 'trendyol', label: 'Orijen', searchTerm: 'orijen' })).status).toBe(409);
  });
});

describe('PATCH /api/watched-brands/[id]', () => {
  it('refuses to strip a Hepsiburada brand of its search term, in Turkish', async () => {
    const created = await add({ marketplaceCode: 'hepsiburada', label: 'Orijen', searchTerm: 'orijen' });
    const res = await PATCH(
      authedRequest('http://x', { method: 'PATCH', body: JSON.stringify({ searchTerm: '', brandRef: '9' }) }),
      { params: Promise.resolve({ id: created.body.id! }) },
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain('arama terimi');
  });
});

it('only offers active unrated cards, then removes the suggestion without losing the cards', async () => {
  const create = async (marketplaceCode: string) =>
    (await add({ marketplaceCode, label: 'Orijen', searchTerm: 'orijen' })).body.id!;
  const ty = await create('trendyol');
  const hb = await create('hepsiburada');
  for (const [id, ratingCount, isActive] of [
    ['pending', 0, true], ['paused', 0, false], ['unknown', null, true], ['rated', 2, true], ['hb', 0, true],
  ] as const) {
    await trackedProductsRepo.addTrackedProduct(appDb, {
      id, ratingCount, isActive, label: id, productRef: id, productUrl: '/x', addedAt: 0,
      watchedBrandId: id === 'hb' ? hb : ty, marketplaceCode: id === 'hb' ? 'hepsiburada' : 'trendyol',
    });
  }
  const get = async () => (await suggestions(authedRequest('http://x'), routeContext())).json();
  const post = async () => (await preview(authedRequest('http://x', {
    method: 'POST', body: JSON.stringify({ watchedBrandId: ty }),
  }), routeContext())).json();
  expect(await post()).toMatchObject({ total: 1, ids: ['pending'] });
  expect(await get()).toMatchObject({ suggestions: expect.arrayContaining([
    expect.objectContaining({ watchedBrandId: ty, marketplaceCode: 'trendyol', productCount: 3, unratedCount: 1, share: 1 / 3 }),
  ]) });
  const patch = await updateProducts(authedRequest('http://x', {
    method: 'PATCH', body: JSON.stringify({ ids: ['pending'], isActive: false }),
  }), routeContext());
  expect(patch.status).toBe(200);
  expect(await post()).toMatchObject({ total: 0, ids: [] });
  expect(await get()).toMatchObject({ suggestions: [{ watchedBrandId: hb, marketplaceCode: 'hepsiburada', unratedCount: 1 }] });
  const registry = await GET(authedRequest('http://x'), routeContext());
  expect(await registry.json()).toMatchObject({ groups: [{ brands: expect.arrayContaining([
    expect.objectContaining({ id: ty, productCount: 4, unratedCount: 2, activeUnratedCount: 0 }),
  ]) }] });
  expect((await trackedProductsRepo.listTrackedProducts(appDb, { activeOnly: true })).map((p) => p.id).sort())
    .toEqual(['hb', 'rated', 'unknown']);
});

// Review 2026-11-25 Y12.
describe('DELETE /api/watched-brands/[id]', () => {
  async function brandWithProducts() {
    const created = await add({ marketplaceCode: 'trendyol', label: 'Test Marka', searchTerm: 'testmarka' });
    for (const ref of ['1', '2']) {
      await trackedProductsRepo.addTrackedProduct(appDb, {
        id: newId(),
        marketplaceCode: 'trendyol',
        productRef: ref,
        productUrl: '/x',
        label: ref,
        isActive: true,
        addedAt: 0,
        watchedBrandId: created.body.id!,
      });
    }
    return created.body.id!;
  }

  it('keeps the products by default', async () => {
    const id = await brandWithProducts();
    const res = await DELETE(authedRequest('http://x', { method: 'DELETE' }), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(200);
    expect(await trackedProductsRepo.listTrackedProducts(appDb)).toHaveLength(2);
  });

  it('deletes the products it found when asked, and says how many', async () => {
    const id = await brandWithProducts();
    const res = await DELETE(authedRequest('http://x?withProducts=1', { method: 'DELETE' }), {
      params: Promise.resolve({ id }),
    });
    expect(await res.json()).toMatchObject({ ok: true, deletedProducts: 2, keptProducts: 0 });
    expect(await trackedProductsRepo.listTrackedProducts(appDb)).toHaveLength(0);
    expect(await watchedBrandsRepo.getWatchedBrand(appDb, id)).toBeUndefined();
  });
});

// Review 2026-11-25 O17.
describe('GET /api/watched-brands', () => {
  it('estimates the seller scan of each brand in minutes', async () => {
    const created = await add({ marketplaceCode: 'trendyol', label: 'Felicia', searchTerm: 'felicia' });
    for (let i = 0; i < 60; i += 1) {
      await trackedProductsRepo.addTrackedProduct(appDb, {
        id: newId(), marketplaceCode: 'trendyol', productRef: String(i), productUrl: '/x', label: String(i),
        isActive: true, addedAt: 0, watchedBrandId: created.body.id!,
      });
    }
    const res = await GET(authedRequest('http://x'), routeContext());
    const body = (await res.json()) as { groups: { brands: { deepScanMinutes: number }[] }[] };
    expect(body.groups[0]!.brands[0]!.deepScanMinutes).toBeGreaterThan(0);
  });
});
