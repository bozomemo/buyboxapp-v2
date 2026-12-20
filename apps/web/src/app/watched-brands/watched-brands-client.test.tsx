import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubFetch } from '@/test-utils';
import { WatchedBrandsClient } from './watched-brands-client';

/**
 * Smoke test for `/watched-brands` (doc 15 §6, Phase 2.7). Shape copied from
 * `tracked-products-client.test.tsx`/`stock-client.test.tsx`: one `fetch` stub per case, one
 * stable phrase asserted per case, no snapshots, no assertions on layout or class names.
 *
 * `WatchedBrandsClient` reads no `next/navigation` hooks, so unlike the listings/tracked-products
 * tests there is no router mock here. It fetches two routes on mount: `/api/watched-brands` (the
 * primary load that gates the loading/error split) and `/api/tracked-products/prune-suggestion`
 * (a reporting-only side panel whose own failure never blocks the primary view — see
 * `watched-brands-client.tsx`'s `load()`). Both are stubbed in every case.
 */

afterEach(() => cleanup());

const EMPTY_SIDE_ROUTES = {
  '/api/tracked-products/prune-suggestion': { body: { suggestions: [] } },
};

describe('WatchedBrandsClient', () => {
  it('loading: shows the loading message and does not crash', async () => {
    stubFetch({
      '/api/watched-brands': { pending: true },
      ...EMPTY_SIDE_ROUTES,
    });

    render(<WatchedBrandsClient />);

    expect(await screen.findByText('Markalar yükleniyor…')).toBeTruthy();
  });

  it('error: shows the failure message and a retry button', async () => {
    stubFetch({
      '/api/watched-brands': { reject: new Error('network down') },
      ...EMPTY_SIDE_ROUTES,
    });

    render(<WatchedBrandsClient />);

    expect(await screen.findByText('network down')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeTruthy();
  });

  it('empty: shows the empty-state sentence, not a bare blank', async () => {
    stubFetch({
      '/api/watched-brands': { body: { groups: [] } },
      ...EMPTY_SIDE_ROUTES,
    });

    render(<WatchedBrandsClient />);

    expect(await screen.findByText('Henüz marka grubu yok.')).toBeTruthy();
  });

  it('populated: shows a watched brand row', async () => {
    stubFetch({
      '/api/watched-brands': {
        body: {
          groups: [
            {
              id: 'g1',
              name: 'Mars',
              note: null,
              brands: [
                {
                  id: 'b1',
                  marketplaceCode: 'trendyol',
                  label: 'Whiskas',
                  brandRef: '104703',
                  searchTerm: 'whiskas',
                  isActive: true,
                  lastSweptAt: Date.now(),
                  lastSweepProductCount: 887,
                  productCount: 887,
                  unratedCount: 574,
                  isOwnBrand: true,
                  noSellerCount: 3,
                  neverLookedCount: 0,
                  suggestedBrandRef: null,
                },
              ],
            },
          ],
        },
      },
      ...EMPTY_SIDE_ROUTES,
    });

    render(<WatchedBrandsClient />);

    expect(await screen.findByText('Whiskas')).toBeTruthy();
  });

  describe('redesign (plan 2026-11-03 phase 2, Task 6)', () => {
    it('page header carries the breadcrumb and row actions keep their titles', async () => {
      stubFetch({
        '/api/watched-brands': {
          body: {
            groups: [
              {
                id: 'g1',
                name: 'Mars',
                note: null,
                brands: [
                  {
                    id: 'b1', marketplaceCode: 'trendyol', label: 'Whiskas', brandRef: '104703', searchTerm: 'whiskas',
                    isActive: true, lastSweptAt: Date.now(), lastSweepProductCount: 887, productCount: 887, unratedCount: 574,
                    isOwnBrand: true, noSellerCount: 3, neverLookedCount: 0, suggestedBrandRef: null,
                  },
                ],
              },
            ],
          },
        },
        ...EMPTY_SIDE_ROUTES,
      });
      render(<WatchedBrandsClient />);
      await screen.findByText('Whiskas');
      expect(screen.getByRole('navigation', { name: 'Konum' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Sadece katalog' }).getAttribute('title')).toBe(
        'Yalnızca katalog: hangi ürünler var? Satıcı/buybox verisi toplanmaz.',
      );
      // The counts include cards nobody sells, which Takip Edilen Ürünler hides by default since
      // 2026-11-08 — so the count links ask for every card, or the list would show fewer rows
      // than the number that was clicked.
      expect(screen.getByRole('link', { name: '887' }).getAttribute('href')).toContain('includeNoSeller=true');
      expect(screen.getByRole('link', { name: '(574 değerlendirmesiz)' }).getAttribute('href')).toContain(
        'includeNoSeller=true',
      );
    });
  });
});

describe('Değerlendirmesi olmayanları duraklat', () => {
  it('distinguishes two Orijen suggestions by marketplace next to the brand and on the action', async () => {
    const suggestions = ['trendyol', 'hepsiburada'].map((marketplaceCode) => ({
      watchedBrandId: 'brand-' + marketplaceCode, marketplaceCode, label: 'Orijen',
      productCount: 100, unratedCount: 20, share: 0.2, currentScanMinutes: 3, prunedScanMinutes: 2,
    }));
    stubFetch({
      '/api/watched-brands': { body: { groups: [{ id: 'g1', name: 'Markalar', note: null, brands: [] }] } },
      '/api/tracked-products/prune-suggestion': { body: { suggestions } },
    });
    render(<WatchedBrandsClient />);
    for (const market of ['Trendyol', 'Hepsiburada']) {
      const button = await screen.findByRole('button', {
        name: 'Değerlendirmesi olmayanları duraklat', description: 'Orijen ' + market,
      });
      const row = within(button.closest('li')!);
      expect(row.getByText('Orijen')).toBeTruthy();
      expect(row.getByText(market)).toBeTruthy();
    }
  });

  async function open(ids: string[], total: number) {
    let remaining = 3;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/watched-brands') {
        return Response.json({ groups: [{ id: 'g1', name: 'Markalar', note: null, brands: [] }] });
      }
      if (url === '/api/tracked-products/prune-suggestion') {
        if (init?.method === 'POST') {
          expect(JSON.parse(String(init.body))).toEqual({ watchedBrandId: 'hb' });
          remaining = total;
          return Response.json({ ids, total });
        }
        return Response.json({ suggestions: remaining ? [{
          label: 'Orijen', marketplaceCode: 'hepsiburada', watchedBrandId: 'hb', productCount: 12,
          unratedCount: remaining, share: remaining / 12, currentScanMinutes: 1, prunedScanMinutes: 1,
        }] : [] });
      }
      if (url === '/api/tracked-products' && init?.method === 'PATCH') {
        expect(JSON.parse(String(init.body))).toEqual({ ids, isActive: false });
        remaining -= ids.length;
        return Response.json({ ok: true, updated: ids.length });
      }
      throw new Error(url);
    }));
    render(<WatchedBrandsClient />);
    fireEvent.click(await screen.findByRole('button', { name: 'Değerlendirmesi olmayanları duraklat' }));
  }

  it('shows the marketplace, exact batch and remaining count after confirmation', async () => {
    await open(['a', 'b'], 3);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Orijen · Hepsiburada');
    expect(dialog.textContent).toContain('2 ürün duraklatılacak');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Duraklat' }));
    expect(await screen.findByText(/2 ürün duraklatıldı\. Kalan 1 ürün/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText('1', { selector: 'strong' })).toBeTruthy());
  });

  it('refreshes a stale suggestion and explains why there is no confirmation', async () => {
    await open([], 0);
    expect(await screen.findByText(/Duraklatılacak ürün kalmadı/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Değerlendirmesi olmayanları duraklat' })).toBeNull());
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });
});

// Review 2026-11-25 Y12: Kaldır left every product the brand found in tracking.
describe('Kaldır', () => {
  const BRAND = {
    id: 'b1', marketplaceCode: 'trendyol', label: 'Test Marka', brandRef: null, searchTerm: 'testmarka',
    isActive: true, lastSweptAt: Date.now(), lastSweepProductCount: 4911, productCount: 4911, unratedCount: 0,
    isOwnBrand: true, noSellerCount: 0, neverLookedCount: 0, suggestedBrandRef: null,
  };

  function deleteUrls(): string[] {
    return vi
      .mocked(fetch)
      .mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === 'DELETE')
      .map((c) => String(c[0]));
  }

  async function openRemove() {
    stubFetch({
      '/api/watched-brands': { body: { groups: [{ id: 'g1', name: 'Mars', note: null, brands: [BRAND] }] } },
      '/api/watched-brands/b1': { body: { ok: true, deletedProducts: 4911, keptProducts: 0 } },
      ...EMPTY_SIDE_ROUTES,
    });
    render(<WatchedBrandsClient />);
    fireEvent.click(await screen.findByRole('button', { name: 'Kaldır' }));
    return screen.findByRole('alertdialog');
  }

  it('offers to delete the products the brand found, off by default', async () => {
    const dialog = await openRemove();
    const box = (await screen.findByRole('checkbox', { name: /4.911 ürünü de sil/ })) as HTMLInputElement;
    expect(dialog.contains(box)).toBe(true);
    expect(box.checked).toBe(false);
    fireEvent.click(screen.getAllByRole('button', { name: 'Kaldır' }).at(-1)!);
    await waitFor(() => expect(deleteUrls()).toEqual(['/api/watched-brands/b1']));
  });

  it('asks the server to delete them when ticked', async () => {
    await openRemove();
    fireEvent.click(await screen.findByRole('checkbox', { name: /4.911 ürünü de sil/ }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Kaldır' }).at(-1)!);
    await waitFor(() => expect(deleteUrls()).toEqual(['/api/watched-brands/b1?withProducts=1']));
  });
});

// Review 2026-11-25 O16, O17.
describe('adding and sweeping', () => {
  const brand = (overrides: Record<string, unknown> = {}) => ({
    id: 'b1', marketplaceCode: 'trendyol', label: 'Felicia', brandRef: null, searchTerm: 'felicia',
    isActive: true, lastSweptAt: null, lastSweepProductCount: null, productCount: 0, unratedCount: 0,
    isOwnBrand: true, noSellerCount: 0, neverLookedCount: 0, suggestedBrandRef: null, deepScanMinutes: 0,
    ...overrides,
  });
  function setup(b = brand()) {
    stubFetch({
      '/api/watched-brands': { body: { ok: true, id: 'new', groups: [{ id: 'g1', name: 'Mars', note: null, brands: [b] }] } },
      ...EMPTY_SIDE_ROUTES,
    });
    render(<WatchedBrandsClient />);
  }
  function postedBody(): Record<string, unknown> | undefined {
    const call = vi
      .mocked(fetch)
      .mock.calls.find(([u, init]) => String(u) === '/api/watched-brands' && (init as RequestInit | undefined)?.method === 'POST');
    return call ? (JSON.parse(String((call[1] as RequestInit).body)) as Record<string, unknown>) : undefined;
  }

  it('asks whether a new brand is ours or a rival, and says it was added', async () => {
    setup();
    await screen.findByText('Felicia');
    fireEvent.click(screen.getByRole('button', { name: 'Marka veya grup ekle' }));
    fireEvent.change(screen.getByLabelText('Marka adı'), { target: { value: 'Rakip Mama' } });
    fireEvent.change(screen.getByLabelText('Arama terimi'), { target: { value: 'rakipmama' } });
    fireEvent.change(screen.getByLabelText('Tür', { selector: 'select' }), { target: { value: 'rival' } });
    fireEvent.click(screen.getByRole('button', { name: 'Marka Ekle' }));
    await waitFor(() => expect(postedBody()).toMatchObject({ label: 'Rakip Mama', isOwnBrand: false }));
    expect(await screen.findByText(/Rakip Mama eklendi/)).toBeTruthy();
  });

  it('says a never-swept brand has no product count yet, instead of "0 ürün"', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Şimdi tara' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/henüz hiç taranmadı/)).toBeTruthy();
    expect(within(dialog).queryByText(/0 ürün kayıtlı/)).toBeNull();
  });

  it('estimates how long the seller scan of a swept brand takes', async () => {
    setup(brand({ productCount: 737, lastSweptAt: Date.now(), deepScanMinutes: 25 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Şimdi tara' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/737 ürün.*yaklaşık 25 dk/s)).toBeTruthy();
  });
});
