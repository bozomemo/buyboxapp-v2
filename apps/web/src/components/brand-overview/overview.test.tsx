import React from 'react';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { PeriodDashboard } from '../period-dashboard';
import { recentMonth } from '../brand-date/dates';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));
const seller = { name: 'Örnek satıcı', market: 'trendyol', ref: '101' };
const sample = {
  id: 'p1',
  brand: 'Acana',
  name: 'Yüksek Protein',
  market: seller.market,
  psf: '12500',
  tracking: true,
  added: 1,
  scanned: 2,
  price: '10000',
  offered: true,
  available: true,
  before: true,
};
const data = {
  brands: ['Acana'],
  markets: [{ code: seller.market, name: 'Trendyol' }],
  cards: [
    sample,
    { ...sample, id: 'p2', name: 'Stoksuz', available: false },
    { ...sample, id: 'p3', name: 'Teklifsiz', offered: false, available: false },
  ],
  cohorts: { start: [], active: [[seller]], new: [[seller]], old: [] },
  trend: [{ at: 4, sellers: 1, price: '10000' }],
  violations: [
    {
      id: 'v1',
      kind: 'belowMin',
      product: 'p1',
      since: 1,
      limit: '11000',
      price: '10000',
      pct: -9.09,
      seller: seller.name,
      ref: seller.ref,
    },
  ],
  findings: [],
  cuts: [],
  sellers: [{ store: seller, brand: 'Acana', verdict: 'undefined' }],
  buybox: [{ store: seller, wins: 5 }],
  initialViolations: 0,
  periodEnd: 4,
  sinceMs: 1,
  autoScan: false,
  stale: [],
};
const period = new URLSearchParams({ ...recentMonth(), brand: 'Acana', market: 'trendyol' }).toString();
beforeEach(() => {
  vi.stubGlobal('React', React);
  window.history.replaceState({}, '', '/?' + period);
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.open = false;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function load(body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => body })),
  );
  render(<PeriodDashboard />);
}
it('preserves the exact scope and links but has no system controls or write requests', async () => {
  load(data);
  const link = await screen.findByRole('link', { name: '1 yeni' });
  expect(link.getAttribute('href')).toBe('/watched-brands/sellers?' + period + '&cohort=new');
  expect(screen.queryByText('Sistem Günlüğü')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    '/api/brand-reports/overview?' + period,
    expect.not.objectContaining({ method: 'POST' }),
  );
  expect(screen.getByText('Tanımsız')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Satıcı' }));
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toContain('· 1');
});
it('distinguishes missing offers from zero stock, filters Turkish text and opens the product chart', async () => {
  load(data);
  expect(await screen.findByText('1 teklifsiz')).toBeTruthy();
  expect(screen.getByText('1 stoksuz')).toBeTruthy();
  fireEvent.click(screen.getByText('1 düşük fiyat'));
  const list = within(screen.getByRole('dialog'));
  fireEvent.change(list.getByRole('searchbox'), { target: { value: '  yUKSEK  ' } });
  expect(list.getByRole('link').getAttribute('href')).toBe(
    '/tracked-products/p1?' + period + '#history-heading',
  );
  expect(list.queryByText('Stoksuz')).toBeNull();
});
it('does not show a misleading zero when a marketplace lacks observations', async () => {
  load({ ...data, cards: [] });
  expect(await screen.findByText('Bu seçimde takibi açık, eşleşmiş veya favori kart yok.')).toBeTruthy();
  expect(screen.queryByText('Açık fiyat ihlali')).toBeNull();
});

it('defaults to listings and keeps the chosen scope when changing filters or opening seller groups', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  load(data);
  const select = screen.getByRole('combobox', { name: 'Ürün kapsamı' }) as HTMLSelectElement;
  expect(select.value).toBe('listed');
  fireEvent.change(select, { target: { value: 'all' } });
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      '/api/brand-reports/overview?' + period + '&scope=all',
      expect.anything(),
    ),
  );
  expect((await screen.findByRole('link', { name: '1 yeni' })).getAttribute('href')).toBe(
    '/watched-brands/sellers?' + period + '&scope=all&cohort=new',
  );
  fireEvent.change(screen.getByRole('combobox', { name: 'Marka' }), { target: { value: '' } });
  expect(new URLSearchParams(location.search).get('scope')).toBe('all');
  expect(new URLSearchParams(location.search).has('brand')).toBe(false);
  await screen.findByRole('link', { name: '1 yeni' });
  fireEvent.change(select, { target: { value: 'listed' } });
  expect(new URLSearchParams(location.search).has('scope')).toBe(false);
  await screen.findByRole('link', { name: '1 yeni' });
  vi.restoreAllMocks();
});
