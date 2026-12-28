import { matches, readFilters, fields, foldSearch, operators } from './column-values';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { NativeListings } from './native-listings';
import type { ListingRow } from './listings-data';
import Page from './page';

function ListingsGrid({ rows, openFilters }: { rows: ListingRow[]; openFilters?: boolean }) {
  return (
    <NativeListings
      rows={rows}
      total={rows.length}
      page={1}
      limit={30}
      range={{ from: '2026-11-14', to: '2026-12-13' }}
      filters={{}}
      filtered={false}
      q=""
      days={30}
      explicit={false}
      initialPanel={openFilters ? 'filters' : null}
      sort={null}
    />
  );
}

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('@buybox/db', () => ({
  brandProductsRepo: { queryBrandProducts: query },
  trackedProductsRepo: { queryTrackedProducts: async () => ({ rows: [], total: 0 }) },
}));
vi.mock('@/lib/server/db', () => ({ getAppDb: () => ({}) }));
vi.mock('@/lib/server/auth/page-guard', () => ({ requirePermission: async () => ({ ok: true }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
afterEach(cleanup);

const row: ListingRow = {
  unlinked: false,
  stock: '7',
  id: 'stock-1',
  name: 'Mama',
  barcode: '012345',
  image: undefined,
  category: 'Kedi',
  brand: 'Acana',
  unitPrice: '—',
  unitPriceKurus: null,
  referencePriceKurus: '10000',
  referencePrice: '₺100,00',
  lanes: [
    {
      deviation: 0.125,
      id: 'a',
      market: 'Hepsiburada',
      price: '₺150,00',
      multiplier: 2,
      trackedId: 'hb',
      ref: 'SKU',
      detail: undefined,
    },
    {
      deviation: null,
      id: 'trendyol',
      market: 'Trendyol',
      price: '—',
      multiplier: 1,
      trackedId: undefined,
      ref: undefined,
      detail: undefined,
    },
  ],
};

it('keeps multiple marketplace lanes and their distinct actions on one stock row', async () => {
  render(<ListingsGrid rows={[row]} />);
  const product = await screen.findByText('Mama');
  const stockRow = product.closest('tbody');
  expect(stockRow?.getAttribute('data-product')).toBe(row.id);
  expect(stockRow?.textContent).toContain('₺150,00');
  expect(stockRow?.textContent).toContain('+%12,50');
  expect(stockRow?.textContent).toContain('×2');
  expect(stockRow?.textContent).toContain('Eşleşmedi');
  expect(screen.getByRole('link', { name: 'Hepsiburada · Kartı aç' }).getAttribute('href')).toBe(
    '/tracked-products/hb',
  );
  expect(screen.getByRole('link', { name: 'Trendyol · Kart bağla' }).getAttribute('href')).toBe(
    '/brand/products/stock-1',
  );
});

it('opens a standalone favourite through the tracked card and displays the offer without a stock link', () => {
  const favourite: ListingRow = {
    ...row,
    unlinked: true,
    stock: null,
    referencePrice: '—',
    name: 'Felicia',
    id: 'favourite:hb',
    lanes: [
      {
        ...row.lanes[0]!,
        multiplier: 1,
        detail: { buyboxSeller: 'PETNOSSA', isFavourite: true } as NonNullable<
          ListingRow['lanes'][number]['detail']
        >,
      },
    ],
  };
  const { container } = render(<ListingsGrid rows={[favourite]} />);
  expect(screen.getByRole('link', { name: 'Felicia' }).getAttribute('href')).toBe('/tracked-products/hb');
  expect(screen.getByText('PETNOSSA')).toBeTruthy();
  expect(screen.getByText('₺150,00')).toBeTruthy();
  expect(screen.getByText('Eşleşmedi')).toBeTruthy();
  expect(container.querySelector('a[href^="/brand/products/"]')).toBeNull();
  expect(matches(favourite, readFilters(JSON.stringify({ match: 'eşleşti' })))).toBe(false);
  expect(matches(favourite, readFilters(JSON.stringify({ match: 'eşleşmedi', seller: 'petnossa' })))).toBe(
    true,
  );
});

it('passes search and page offset to the repository and uses the server total', async () => {
  query.mockResolvedValue({ rows: [], total: 72 });
  render(await Page({ searchParams: Promise.resolve({ page: '2' }) }));
  expect(query).toHaveBeenCalledWith({}, { limit: 30, offset: 30 });
  expect(screen.getByText(/72 ürün/)).toBeTruthy();
  expect(screen.getByText('Bu sayfada ürün yok.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Sonraki sayfa' }).hasAttribute('disabled')).toBe(false);
  expect(screen.getByText('Sayfa 2 / 3')).toBeTruthy();
});

it('combines filters across columns and matches each marketplace value separately', () => {
  expect(Object.keys(fields)).toHaveLength(17);
  const filters = readFilters(
    JSON.stringify({ name: '012345', price: 'hepsiburada', category: 'kedi', unknown: 'unused' }),
  );
  expect(filters).not.toHaveProperty('unknown');
  expect(matches(row, filters)).toBe(true);
  expect(matches(row, { ...filters, price: { type: 'contains', filter: '149' } })).toBe(false);
  expect(matches(row, { match: { type: 'contains', filter: 'Trendyol Eşleşmedi' } })).toBe(true);
});

it('opens the native filters panel with the legacy and summary fields', async () => {
  render(<ListingsGrid rows={[row]} openFilters />);
  const panel = await screen.findByRole('complementary', { name: /Filtreler/ });
  expect(panel.textContent).toContain('Buybox satıcı');
  expect(panel.textContent).toContain('Tahmini kâr');
  expect(panel.textContent).toContain('Ürün bilgileri');
});

it('matches Turkish letters symmetrically and trims both ends', () => {
  for (const group of ['Iıiİ', 'OÖoö', 'ÜUüu', 'SŞsş', 'CÇcç', 'GĞgğ']) {
    expect(new Set([...group].map((c) => foldSearch('  ' + c + '  '))).size).toBe(1);
  }
  const sample = { ...row, category: '  Çiğ Köpek Ödülü  ' };
  for (const [i, filter] of ['kopek', 'kus', 'cig kopek odulu', 'kedi', 'cig', 'odulu'].entries()) {
    expect(
      matches(
        sample,
        readFilters(JSON.stringify({ category: { type: operators[i], filter: '  ' + filter + '  ' } })),
      ),
    ).toBe(true);
  }
  expect(matches(sample, { category: { type: 'notContains', filter: 'KÖPEK' } })).toBe(false);
});
it('finds folded stock names before enriching a page', async () => {
  query
    .mockReset()
    .mockResolvedValueOnce({ rows: [{ name: 'Uyuşmaz', barcode: null }], total: 2 })
    .mockResolvedValueOnce({ rows: [{ name: 'Başka', barcode: '123' }], total: 2 });
  render(await Page({ searchParams: Promise.resolve({ q: '  ğöç  ' }) }));
  expect(query.mock.calls[1]?.[1]).toEqual({ limit: 30, offset: 1 });
  expect(screen.getByText('0 ürün')).toBeTruthy();
});
