import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import type { ListingRow } from '@/app/brand/listings/listings-data';
import { queryListings } from '@/app/brand/listings/query-listings';
import { readFilters, matches } from '@/app/brand/listings/column-values';
import { NativeListings } from './native-listings';
import { layout, restore as readLayout, move } from '@/components/native-table/model';
const restore = (raw: string | null) => readLayout(raw, defaults());
import {
  defaults,
  exportRows,
  readSort,
  comparator,
  storage,
  sortSource,
  type Sort,
  type Lane,
  type Basis,
} from './columns';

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
function example(product = row, sort: Sort | null = null) {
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
      sort={sort}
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
it('exports one row per product with separate marketplace columns and quotes unsafe cells', () => {
  const file = exportRows([{ ...row, name: '=3+1' }], defaults(), ';');
  expect(file.split('\r\n')).toHaveLength(2);
  expect(file).toContain('"Ürün adı";"Barkod";"Kategori";"Marka";"Birim fiyat";"PSF";"Stok"');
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

function pricedLane(
  market: 'Hepsiburada' | 'Trendyol',
  profit: number | null,
  price: number,
  primary = true,
): Lane {
  const marketplaceCode = market === 'Hepsiburada' ? 'hepsiburada' : 'trendyol';
  const id = marketplaceCode + (primary ? '1' : '2');
  return {
    ...row.lanes[0]!,
    id,
    market,
    trackedId: id,
    price: String(price),
    detail: {
      id,
      marketplaceCode,
      productRef: id,
      productUrl: null,
      label: 'Mama',
      isActive: true,
      isFavourite: false,
      lastScrapedAt: 1,
      sellerCount: 2,
      buyboxSeller: 'Shop',
      buyboxPrice: String(price),
      buyboxPriceSource: 'price',
      unitPrice: String(price),
      brandProduct: { id: 'stock', name: 'Mama', unitMultiplier: 1, isPrimary: primary },
      referencePrice: null,
      minPrice: null,
      upperBound: null,
      upperBoundIsReferencePrice: false,
      cardUpperBound: null,
      cardMinPrice: null,
      bandStatus: 'unknown',
      openViolation: null,
      profitMissing: null,
      profit:
        profit === null
          ? null
          : {
              commissionRate: 10,
              commissionSource: 'default',
              commission: '0',
              cargo: '0',
              operation: '0',
              fixedSaleFee: '0',
              cost: '0',
              profit: String(profit),
              profitPct: -profit,
              breakEvenPrice: null,
            },
    },
  };
}
function listing(id: string, hb: number | null, ty: number | null): ListingRow {
  return { ...row, id, lanes: [pricedLane('Hepsiburada', hb, 20000), pricedLane('Trendyol', ty, 10000)] };
}

const scenarios: [Basis, string[], string][] = [
  ['hepsiburada', ['b', 'a', 'd', 'c'], 'Hepsiburada'],
  ['trendyol', ['a', 'c', 'b', 'd'], 'Trendyol'],
  ['min', ['a', 'b', 'c', 'd'], 'Trendyol'],
  ['max', ['c', 'a', 'b', 'd'], 'Hepsiburada'],
];
it.each(scenarios)(
  'sorts profit by %s across pages, retaining missing values at the end',
  async (basis, ids, market) => {
    const input = [
      listing('d', null, null),
      listing('a', 400, -300),
      listing('b', -100, 600),
      listing('c', null, 0),
    ];
    const sort: Sort = { id: 'profit', direction: 'asc', basis };
    expect(readSort('profit.asc.' + basis)).toEqual(sort);
    expect([...input].sort(comparator(sort)).map((r) => r.id)).toEqual(ids);
    expect(sortSource(input[1]!, sort)?.lane.market).toBe(market);
    expect(sortSource(input[0]!, sort)).toBeUndefined();
    const reversed = { ...sort, direction: 'desc' as const };
    const known = ids.filter((id) =>
      sortSource(
        input.find((r) => r.id === id)!,
        sort,
      ),
    );
    expect([...input].sort(comparator(reversed)).map((r) => r.id)).toEqual([
      ...known.reverse(),
      ...ids.slice(known.length),
    ]);
    query.mockImplementation(async (_db, options: { offset: number; limit: number }) => ({
      rows: input.slice(options.offset, options.offset + options.limit),
      total: input.length,
    }));
    const page = await queryListings({ page: '2', q: 'mama' }, 1, comparator(sort));
    expect(page.rows.map((r) => r.id)).toEqual([ids[1]]);
    expect(page.total).toBe(4);
  },
);

it('compares the requested field, selects the primary card and does not borrow a missing marketplace', () => {
  const hb = pricedLane('Hepsiburada', 150, 900, true);
  const other = pricedLane('Hepsiburada', 350, 1200, false);
  const ty = pricedLane('Trendyol', 80, 1500);
  const product = { ...row, lanes: [other, hb, ty] };
  const sort: Sort = { id: 'profit', basis: 'hepsiburada', direction: 'asc' };
  expect(sortSource(product, sort)?.lane).toBe(hb);
  expect(sortSource(product, { ...sort, basis: 'max' })?.lane).toBe(other);
  expect(sortSource(product, { ...sort, basis: 'min' })?.lane).toBe(ty);
  expect(sortSource(product, { ...sort, id: 'price', basis: 'min' })?.lane).toBe(hb);
  expect(sortSource(product, { ...sort, id: 'commission', basis: 'max' })?.lane).toBe(other);
  expect(sortSource({ ...row, unlinked: true, lanes: [ty] }, sort)).toBeUndefined();
  expect(readSort('price.asc')).toEqual({ id: 'price', direction: 'asc' });
  for (const raw of [
    'profit.asc.bad',
    'profit.asc.max.extra',
    'actions.asc.min',
    'name.desc.min',
    'price.asc.constructor',
  ])
    expect(readSort(raw)).toBeNull();
});

it('selects a basis in the header, preserves URL filters, changes direction and clears the order', () => {
  const original = location.href;
  try {
    window.history.replaceState(
      null,
      '',
      '/brand/listings?page=3&size=15&panel=filters&from=2026-12-01&filters=kept',
    );
    const product = listing('sample', 300, 500);
    localStorage.setItem(storage, JSON.stringify([{ id: 'profit', visible: true }]));
    const initial = example(product);
    const trigger = screen.getByRole('button', { name: 'Tahmini kâr sırala' });
    fireEvent.click(trigger);
    const menu = within(screen.getByRole('dialog', { name: 'Tahmini kâr sıralama ölçütü' }));
    expect(menu.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Hepsiburada',
      'Trendyol',
      'En düşük kâr',
      'En yüksek kâr',
    ]);
    fireEvent.click(menu.getByRole('button', { name: 'En yüksek kâr' }));
    const url = new URL(replace.mock.calls.at(-1)![0], location.origin);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      size: '15',
      panel: 'filters',
      from: '2026-12-01',
      filters: 'kept',
      sort: 'profit.desc.max',
    });
    initial.unmount();
    const { container } = example(product, readSort(url.searchParams.get('sort')!));
    const marked = container.querySelectorAll('td[data-sort-source="true"]');
    expect(marked).toHaveLength(1);
    expect(marked[0]?.getAttribute('data-id')).toBe('profit');
    expect(marked[0]?.closest('tr')?.rowIndex).toBe(2);
    expect(screen.getByRole('columnheader', { name: 'Tahmini kâr' }).getAttribute('aria-sort')).toBe(
      'descending',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tahmini kâr artan sırala' }));
    expect(replace.mock.calls.at(-1)?.[0]).toContain('sort=profit.asc.max');
    const active = screen.getByRole('button', { name: 'Tahmini kâr sırala' });
    fireEvent.click(active);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(active);
    fireEvent.click(active);
    fireEvent.click(screen.getByRole('button', { name: 'Sıralamayı kaldır' }));
    expect(replace.mock.calls.at(-1)?.[0]).not.toContain('sort=');
  } finally {
    window.history.replaceState(null, '', original);
  }
});

it('ignores a delayed scroll event after opening, then closes when the table actually moves', () => {
  example();
  const scroller = screen.getByRole('region', { name: 'İlanlar tablosu' });
  scroller.scrollLeft = 100;
  fireEvent.click(screen.getByRole('button', { name: 'Pazaryeri fiyatı sırala' }));
  fireEvent.scroll(scroller);
  expect(screen.getByRole('dialog', { name: 'Pazaryeri fiyatı sıralama ölçütü' })).toBeTruthy();
  scroller.scrollLeft = 200;
  fireEvent.scroll(scroller);
  expect(screen.queryByRole('dialog', { name: 'Pazaryeri fiyatı sıralama ölçütü' })).toBeNull();
});

it('shows profit and margin in the same tone and leaves zero or missing data neutral', () => {
  localStorage.setItem(storage, JSON.stringify([{ id: 'profit', visible: true }]));
  const { container } = example(listing('p', -325, 500));
  const signs = () =>
    Array.from(document.querySelectorAll('[data-id="profit"] [data-sign]')).map((e) =>
      e.getAttribute('data-sign'),
    );
  expect(signs()).toEqual(['-1', '1']);
  expect(container.querySelector('[data-id="profit"] [data-sign="1"] strong')?.textContent).toContain('+');
  cleanup();
  example(listing('empty', 0, null));
  expect(signs()).toEqual(['0']);
});

it('downloads all batches in screen order with independent typed Excel columns, including extra cards', async () => {
  const { downloadListings } = await import('@/app/api/brand/listings/listing-workbook');
  const { default: ExcelJS } = await import('exceljs');
  const first = listing('first', -1234, 1800);
  first.lanes.push(pricedLane('Hepsiburada', 222, 10000, false));
  const rows = [
    ...Array.from({ length: 30 }, (_, i) => listing(String(i), 100, 50)),
    { ...first, name: '=Mama' },
    { ...row, name: 'Farklı' },
  ];
  query.mockImplementation((_db, { offset, limit }) => ({
    rows: rows.slice(offset, offset + limit),
    total: rows.length,
  }));
  const params = new URLSearchParams({
    columns: 'name,category,stock,price,profit',
    sort: 'profit.asc.hepsiburada',
    q: 'mama',
    page: '2',
  });
  const response = await downloadListings(params, 5000);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-disposition')).toContain('.xlsx');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(
    Buffer.from(await response.arrayBuffer()) as unknown as Parameters<typeof book.xlsx.load>[0],
  );
  const sheet = book.worksheets[0]!;
  const heads = sheet.getRow(1).values as string[];
  const cell = (label: string, r = 2) => sheet.getCell(r, heads.indexOf(label));
  expect(sheet.rowCount).toBe(32);
  expect(sheet.hasMerges).toBe(false);
  expect(sheet.autoFilter).toBeTruthy();
  expect(sheet.views[0]?.state).toBe('frozen');
  expect(cell('Barkod').value).toBe('012345');
  expect(cell('Ürün adı').value).toBe('=Mama');
  expect(cell('Ürün adı').formula).toBeUndefined();
  expect(cell('PSF').value).toBe(100);
  expect(cell('Stok').value).toBe(7);
  expect(cell('Hepsiburada · Fiyat').value).toBe(200);
  expect(cell('Trendyol · Fiyat').value).toBe(100);
  expect(cell('Hepsiburada · Tahmini kâr').value).toBe(-12.34);
  expect(cell('Hepsiburada 2 · Tahmini kâr').value).toBe(2.22);
  expect(cell('Hepsiburada 2 · Tahmini kâr', 3).value).toBeNull();
  expect(cell('Trendyol · Tahmini kâr').value).toBe(18);
  expect(cell('Trendyol · Kâr oranı').numFmt).toContain('%');
  expect(cell('Hepsiburada · Tahmini kâr').font.color?.argb).toBe('FFB42318');
  expect(cell('Trendyol · Tahmini kâr').font.color?.argb).toBe('FF067647');
  expect(heads).not.toContain('Trendyol · Komisyon');
  expect((await downloadListings(params, 10)).status).toBe(413);
  expect((await downloadListings(new URLSearchParams('columns=image,actions'), 5000)).status).toBe(400);
});
