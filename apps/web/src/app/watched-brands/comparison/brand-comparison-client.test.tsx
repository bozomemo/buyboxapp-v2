import { recent, bounds } from '@/components/brand-date/dates';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lastRequestParam, stubFetch } from '@/test-utils';
import { BrandComparisonClient } from './brand-comparison-client';

/**
 * Smoke test for `/watched-brands/comparison` (doc 15 §6, Phase 4.4 — Tier C). Shape copied from
 * `brand-sellers-client.test.tsx`: one `fetch` stub per case, one stable phrase asserted per case,
 * no snapshots, no assertions on layout or class names.
 *
 * `BrandComparisonClient` reads no `next/navigation` hooks, so there is no router mock here. It
 * fetches one route on mount, `/api/brand-reports/comparison` (routes match on pathname only, see
 * `stubFetch`), which gates the loading/error split.
 */

afterEach(() => cleanup());

const ROUTE = '/api/brand-reports/comparison';

describe('BrandComparisonClient', () => {
  it('loading: shows the loading message and does not crash', async () => {
    stubFetch({ [ROUTE]: { pending: true } });

    render(<BrandComparisonClient />);

    expect(await screen.findByText('Karşılaştırma yükleniyor…')).toBeTruthy();
  });

  it('error: shows the failure message and a retry button', async () => {
    stubFetch({ [ROUTE]: { reject: new Error('network down') } });

    render(<BrandComparisonClient />);

    expect(await screen.findByText('network down')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeTruthy();
  });

  it('empty: shows the no-data-this-period sentence', async () => {
    stubFetch({
      [ROUTE]: {
        body: {
          window: { sinceMs: 0, untilMs: 1 },
          brands: [],
          series: [],
          index: null,
          hasCompetitorBrand: false,
        },
      },
    });

    render(<BrandComparisonClient />);

    expect(
      await screen.findByText('Bu dönemde hiçbir marka için kayıtlı bakış yok.', { exact: false }),
    ).toBeTruthy();
  });

  it('populated: shows a brand row', async () => {
    stubFetch({
      [ROUTE]: {
        body: {
          window: { sinceMs: 0, untilMs: 1 },
          brands: [{ id: 'b1', label: 'Whiskas', marketplaceCode: 'trendyol', isOwnBrand: true }],
          series: [
            {
              id: 'b1',
              label: 'Whiskas',
              marketplaceCode: 'trendyol',
              isOwnBrand: true,
              points: [{ dayMs: Date.now(), avgPrice: '10000', sellerCount: 3, productsWithOffers: 2 }],
              windowAvgPrice: '10000',
            },
          ],
          index: null,
          hasCompetitorBrand: false,
        },
      },
    });

    render(<BrandComparisonClient />);

    // "Whiskas" renders twice — once as the filter chip, once as the summary row's link — so
    // assert on the row link specifically rather than the ambiguous text.
    expect(await screen.findByRole('link', { name: 'Whiskas' })).toBeTruthy();
  });

  // Review 2026-11-25 Y11: the last day is a UTC-midnight bucket; shown as "23sa 34dk önce" it read
  // as stale data minutes after a scrape. It is a day, so it is shown as one.
  it('shows the last data day as a date, not as time elapsed since a bucket start', async () => {
    const day = Date.UTC(2026, 10, 25);
    stubFetch({
      [ROUTE]: {
        body: {
          window: { sinceMs: 0, untilMs: 1 },
          brands: [{ id: 'b1', label: 'Whiskas', marketplaceCode: 'trendyol', isOwnBrand: true }],
          series: [
            {
              id: 'b1',
              label: 'Whiskas',
              marketplaceCode: 'trendyol',
              isOwnBrand: true,
              points: [{ dayMs: day, avgPrice: '10000', sellerCount: 3, productsWithOffers: 2 }],
              windowAvgPrice: '10000',
            },
          ],
          index: null,
          hasCompetitorBrand: false,
        },
      },
    });
    render(<BrandComparisonClient />);
    await screen.findByRole('link', { name: 'Whiskas' });
    expect(screen.getByText('25.11.2026')).toBeTruthy();
    expect(screen.queryByText(/önce/)).toBeNull();
    // The average mixes every pack size of the brand; the header has to say so.
    expect(screen.getByRole('columnheader', { name: 'Ort. fiyat (tüm ürünler)' })).toBeTruthy();
  });

  it('a selected brand carries a check mark, not only a fill', async () => {
    stubFetch({
      [ROUTE]: {
        body: {
          window: { sinceMs: 0, untilMs: 1 },
          brands: [
            { id: 'b1', label: 'Whiskas', marketplaceCode: 'trendyol', isOwnBrand: true },
            { id: 'b2', label: 'Felix', marketplaceCode: 'trendyol', isOwnBrand: false },
          ],
          series: [],
          index: null,
          hasCompetitorBrand: false,
        },
      },
    });
    render(<BrandComparisonClient />);
    // No selection means every brand is in; choosing one leaves the other out.
    fireEvent.click(await screen.findByRole('button', { name: /Whiskas/ }));
    const on = screen.getByRole('button', { name: /Whiskas/ });
    const off = screen.getByRole('button', { name: /Felix/ });
    expect(on.getAttribute('aria-pressed')).toBe('true');
    expect(on.querySelector('svg')).toBeTruthy();
    expect(off.getAttribute('aria-pressed')).toBe('false');
    expect(off.querySelector('svg')).toBeNull();
  });

  describe('redesign (plan 2026-11-03 phase 2, Task 8)', () => {
    it('comparison summary is a region and period a segmented filter', async () => {
      // A clock that moves on every read, so an option value recomputed per render can never
      // equal the stored selection by luck.
      let t = 1_800_000_000_000;
      vi.spyOn(Date, 'now').mockImplementation(() => (t += 1000));
      stubFetch({
        [ROUTE]: {
          body: { window: { sinceMs: 0, untilMs: 1 }, brands: [], series: [], index: null, hasCompetitorBrand: false },
        },
      });
      render(<BrandComparisonClient />);
      await screen.findByText('Bu dönemde hiçbir marka için kayıtlı bakış yok.', { exact: false });
      expect(screen.getByRole('region', { name: 'Dönem özeti' })).toBeTruthy();
      expect(screen.getByRole('button', { name: /^Dönem:/ }).getAttribute('aria-haspopup')).toBe('dialog');
      expect(screen.getByRole('navigation', { name: 'Konum' })).toBeTruthy();
    });

    it('choosing a period re-fetches from that many days ago and keeps it pressed', async () => {
      // A 7/30/90 option is a day count; storing it as the start instant asked for data since
      // 1970 and left "Son 30 gün" pressed (user-guide review 2026-11-18).
      const NOW = 1_800_000_000_000;
      const spy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
      try {
        stubFetch({
          [ROUTE]: {
            body: { window: { sinceMs: 0, untilMs: 1 }, brands: [], series: [], index: null, hasCompetitorBrand: false },
          },
        });
        render(<BrandComparisonClient />);
        const trigger = await screen.findByRole('button', { name: /^Dönem:/ });
      fireEvent.click(trigger);
        fireEvent.click(screen.getByRole('button', { name: 'Son 1 Hafta' }));
        await waitFor(() => expect(Number(lastRequestParam(ROUTE, 'sinceMs'))).toBe(bounds(recent(7,NOW)).sinceMs));
        fireEvent.click(trigger);
        expect(screen.getByRole('button', { name: 'Son 1 Hafta' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByRole('button', { name: 'Son 1 Ay' }).getAttribute('aria-pressed')).toBe('false');
      } finally {
        spy.mockRestore();
      }
    });
  });
});
