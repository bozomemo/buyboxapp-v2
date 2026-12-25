import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import type { ListingRow } from '@/app/brand/listings/listings-data';
import { queryListings } from '@/app/brand/listings/query-listings';
import { readFilters, matches } from '@/app/brand/listings/column-values';
import { NativeListings } from './native-listings';
import { layout, restore as readLayout, move } from '@/components/native-table/model';
const restore = (raw: string | null) => readLayout(raw, defaults());
import { defaults, exportRows, readSort, comparator, storage } from './columns';

const { query, replace } = vi.hoisted(() => ({ query: vi.fn(), replace: vi.fn() }));
vi.mock('@buybox/db', () => ({
  brandProductsRepo: { queryBrandProducts: query },
  trackedProductsRepo: { queryTrackedProducts: async () => ({ rows: [], total: 0 }) },
}));
vi.mock('@/lib/server/db', () => ({ getAppDb: () => ({}) }));
vi.mock('@/app/brand/listings/listings-data', () => ({
  productRow: async (r: ListingRow) => r,
  favouriteRows: async () => [],
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace, push: vi.fn() }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  vi.clearAllMocks();
});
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
function example(product = row) {
  return render(
    <NativeListings
      rows={[product]}
      total={1}
      page={1}
      limit={30}
      range={{ from: '2026-11-14', to: '2026-12-13' }}
      filters={{}}
      filtered={false}
      q=""
      days={30}
      explicit={false}
      initialPanel={null}
      sort={null}
    />,
  );
}

it('renders a single stock item with distinct marketplace actions without a grid runtime', () => {
  const { container } = example();
  expect(container.querySelector('.ag-root-wrapper')).toBeNull();
  const group = screen.getByText('Mama').closest('tbody')!;
  expect(group.rows).toHaveLength(2);
  expect(group.querySelector('td[data-id="name"]')?.getAttribute('rowspan')).toBe('2');
  expect(group.textContent).toContain('₺150,00');
  expect(group.textContent).toContain('+%12,50');
  expect(group.textContent).toContain('×2');
  expect(screen.getByRole('link', { name: 'Hepsiburada · Kartı aç' }).getAttribute('href')).toBe(
    '/tracked-products/hb',
  );
  expect(screen.getByRole('link', { name: 'Trendyol · Kart bağla' }).getAttribute('href')).toBe(
    '/brand/products/stock-1',
  );
  fireEvent.click(screen.getByLabelText('Mama seç'));
  expect(screen.getByRole('button', { name: 'Seçilenleri indir' })).toBeTruthy();
});
it('keeps the same six operations for header and side filters and normalizes the URL', () => {
  example();
  fireEvent.click(screen.getByRole('button', { name: 'Ürün bilgileri filtresi' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getAllByRole('option')).toHaveLength(6);
  fireEvent.change(dialog.getByRole('combobox'), { target: { value: 'startsWith' } });
  fireEvent.change(dialog.getByRole('searchbox'), { target: { value: '  ğÜç  ' } });
  fireEvent.click(dialog.getByText('Uygula'));
  const filters = readFilters(
    new URL(replace.mock.calls[0]![0], window.location.origin).searchParams.get('filters')!,
  );
  expect(filters.name).toEqual({ type: 'startsWith', filter: 'ğÜç' });
  expect(matches({ ...row, name: 'Guclu' }, filters)).toBe(true);
  fireEvent.click(screen.getByText('Filtreler'));
  const panel = screen.getByRole('complementary', { name: 'Filtreler' });
  expect(panel.querySelectorAll('details')).toHaveLength(23);
  expect(panel.querySelectorAll('details:first-child option')).toHaveLength(6);
});
it('persists changes in its own storage and restores the default 8 of 25 columns', () => {
  example();
  fireEvent.click(screen.getByText('Kolonlar'));
  const panel = within(screen.getByRole('complementary', { name: 'Kolonlar' }));
  expect(panel.getAllByRole('checkbox')).toHaveLength(25);
  fireEvent.click(panel.getByLabelText('Buybox satıcı'));
  expect(restore(localStorage.getItem(storage)).filter((c) => c.visible)).toHaveLength(9);
  fireEvent.click(panel.getByText('Varsayılan düzene dön'));
  expect(restore(localStorage.getItem(storage)).filter((c) => c.visible)).toHaveLength(8);
  expect(localStorage.getItem('brand.listings.columns.v1')).toBeNull();
});
it('validates saved layouts, reorders columns and keeps sticky offsets usable on phones', () => {
  const list = restore(
    JSON.stringify([{ id: 'name', pin: 'left', width: 10000 }, { id: 'name' }, { id: 'unknown' }]),
  );
  expect(list).toHaveLength(25);
  expect(list[0]?.width).toBe(580);
  expect(layout(list, 1250)[0]).toMatchObject({ pin: 'left', offset: 40 });
  expect(layout(list, 360)[0]?.pin).toBeNull();
  expect(move(list, 'image', 'name')[0]?.id).toBe('image');
  expect(restore('bad')).toEqual(defaults());
  expect(readSort('unknown.asc')).toBeNull();
  expect(readSort('name.desc.extra')).toBeNull();
});
it('orders every matched product before applying a page, with missing values last', async () => {
  const input = [
    { ...row, name: 'Çilek', id: 'c' },
    { ...row, name: 'Zeytin', id: 'z' },
    { ...row, name: 'Armut', id: 'a' },
  ];
  query.mockImplementation(async (_db, options: { offset: number; limit: number }) => ({
    rows: input.slice(options.offset, options.offset + options.limit),
    total: 3,
  }));
  const result = await queryListings(
    { page: '2', filters: JSON.stringify({ category: 'KEdi' }) },
    1,
    comparator({ id: 'name', direction: 'asc' }),
  );
  expect(result.total).toBe(3);
  expect(result.rows.map((r) => r.id)).toEqual(['c']);
  const missing = { ...row, lanes: [] };
  expect([missing, row].sort(comparator({ id: 'deviation', direction: 'desc' }))[0]).toBe(row);
  const high = { ...row, referencePrice: '₺1.000,00' };
  expect([high, row].sort(comparator({ id: 'stock', direction: 'asc' }))[0]).toBe(row);
});
it('exports visible data once per marketplace and quotes unsafe spreadsheet cells', () => {
  const file = exportRows([{ ...row, name: '=3+1' }], defaults(), ';');
  expect(file.split('\r\n')).toHaveLength(3);
  expect(file).toContain('Hepsiburada');
  expect(file).toContain('Trendyol');
  expect(file).toContain("'=3+1");
  expect(file).not.toContain('Tahmini kâr');
});

function reportSelection(product: ListingRow) {
  const post = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', post);
  const { container } = example(product);
  fireEvent.click(screen.getByLabelText('Mama seç'));
  const dialog = container.querySelector('dialog')!;
  dialog.showModal = () => dialog.setAttribute('open', '');
  dialog.close = () => dialog.removeAttribute('open');
  return { post, picker: within(dialog) };
}
it('adds a single chosen card and can remove just the other marketplace', async () => {
  const ty = { ...row.lanes[1]!, trackedId: 'ty1', ref: '111' };
  const { post, picker } = reportSelection({
    ...row,
    lanes: [row.lanes[0]!, ty, { ...ty, id: 'ty2', trackedId: 'ty2', ref: '222' }],
  });
  fireEvent.click(screen.getByText('Rapora ekle'));
  expect(picker.getAllByRole('checkbox', { checked: false })).toHaveLength(3);
  expect(picker.getByText('Seçilenleri ekle').hasAttribute('disabled')).toBe(true);
  fireEvent.click(picker.getByText('Sadece Trendyol'));
  expect(picker.getAllByRole('checkbox', { checked: true })).toHaveLength(2);
  fireEvent.click(picker.getByRole('checkbox', { name: /111/ }));
  fireEvent.click(picker.getByText('Seçilenleri ekle'));
  await screen.findByText('Rapor seçimi kaydedildi.');
  expect(JSON.parse(post.mock.calls[0]![1].body)).toEqual({ ids: ['ty2'], add: true });
  fireEvent.click(screen.getByText('Rapordan çıkar'));
  expect(picker.queryAllByRole('checkbox', { checked: true })).toHaveLength(0);
  fireEvent.click(picker.getByText('Sadece Hepsiburada'));
  fireEvent.click(picker.getByText('Seçilenleri çıkar'));
  await screen.findByText('Seçilen kartlar rapordan çıkarıldı.');
  expect(JSON.parse(post.mock.calls[1]![1].body)).toEqual({ ids: ['hb'], add: false });
  expect(post).toHaveBeenCalledTimes(2);
});
it('skips the unlinked marketplace placeholder and allows cancelling without saving', () => {
  const { post, picker } = reportSelection(row);
  fireEvent.click(screen.getByText('Rapora ekle'));
  expect(picker.getAllByRole('checkbox')).toHaveLength(1);
  expect(picker.getByRole('checkbox', { name: /SKU/, checked: true })).toBeTruthy();
  fireEvent.click(picker.getByText('Vazgeç'));
  expect(post).not.toHaveBeenCalled();
});
