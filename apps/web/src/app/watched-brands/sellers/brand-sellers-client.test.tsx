import { recent, bounds } from '@/components/brand-date/dates';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as csvModule from '@/lib/csv';
import { lastRequestParam, stubFetch } from '@/test-utils';
import { BrandSellersClient } from './brand-sellers-client';

/**
 * Smoke test for `/watched-brands/sellers` (doc 15 §6, Phase 3.3). Shape copied from
 * `policy-client.test.tsx`/`seller-detail-client.test.tsx`: one `fetch` stub per case, one stable
 * phrase asserted per case, no snapshots, no assertions on layout or class names.
 *
 * `BrandSellersClient` reads no `next/navigation` hooks, so there is no router mock here. It
 * fetches one route on mount, `/api/brand-reports/sellers` (with or without query parameters —
 * routes match on pathname only, see `stubFetch`), which gates the loading/error split. The
 * seller-identity panel (`seller-identity-panel.tsx`) is opened only on a row click and fetches
 * its own route, so it never runs in these four cases.
 */

afterEach(() => cleanup());

const ROUTE = '/api/brand-reports/sellers';

describe('BrandSellersClient', () => {
  it('loading: shows the loading message and does not crash', async () => {
    stubFetch({ [ROUTE]: { pending: true } });

    render(<BrandSellersClient />);

    expect(await screen.findByText('Rapor yükleniyor…')).toBeTruthy();
  });

  it('error: shows the failure message and a retry button', async () => {
    stubFetch({ [ROUTE]: { reject: new Error('network down') } });

    render(<BrandSellersClient />);

    expect(await screen.findByText('network down')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeTruthy();
  });

  it('empty: shows the empty-state sentence when there is no offer record yet', async () => {
    stubFetch({
      [ROUTE]: {
        body: {
          filters: { sinceMs: 0, untilMs: 1, marketplaceCode: null, watchedBrandId: null, groupId: null },
          groups: [],
          brands: [],
          sellers: [],
          unidentifiedCount: 0,
          buybox: { totalLooks: 0, unidentifiedLooks: 0 },
        },
      },
    });

    const { container } = render(<BrandSellersClient />);

    // The sentence is interrupted mid-run by an inline element (the job's name), so
    // no single node's own text equals it exactly — assert on the rendered text as a whole rather
    // than one element's `textContent`.
    await screen.findByRole('table', { name: 'Marka satıcıları' });
    expect(container.textContent).toContain('Bu dönemde hiç teklif kaydı yok.');
  });

  it('populated: shows a seller row', async () => {
    stubFetch({
      [ROUTE]: {
        body: {
          filters: { sinceMs: 0, untilMs: 1, marketplaceCode: null, watchedBrandId: null, groupId: null },
          groups: [{ id: 'g1', name: 'Mars' }],
          brands: [{ id: 'b1', groupId: 'g1', label: 'Whiskas', marketplaceCode: 'trendyol' }],
          sellers: [
            {
              marketplaceCode: 'trendyol',
              sellerRef: 'S1',
              sellerName: 'Test Satıcı',
              groupId: null,
              groupName: null,
              operatorNote: null,
              productCount: 5,
              observationCount: 20,
              buyboxCount: 4,
              cheapestCount: 6,
              buyboxRate: 0.2,
              buyboxSharePct: 12,
              cheapestRate: 0.3,
              avgDeviationPct: null,
              verdict: null,
              minPrice: null,
              maxPrice: null,
              firstSeenAt: Date.now(),
              lastSeenAt: Date.now(),
            },
          ],
          unidentifiedCount: 0,
          buybox: { totalLooks: 4, unidentifiedLooks: 0 },
        },
      },
    });

    render(<BrandSellersClient />);

    expect(await screen.findByText('Test Satıcı')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Filtreler' }));
    const filters = await screen.findByRole('complementary', { name: 'Filtreler' });
    expect(filters.textContent).toContain('Piyasa sapması');
    fireEvent.click(screen.getByRole('button', { name: 'Kolonlar' }));
    const panel = await screen.findByRole('complementary', { name: 'Kolonlar' });
    expect(within(panel).getAllByRole('checkbox')).toHaveLength(19);
  });

  describe('redesign (plan 2026-11-03 phase 2, Task 5)', () => {
    const EMPTY = {
      filters: { sinceMs: 0, untilMs: 1, marketplaceCode: null, watchedBrandId: null, groupId: null },
      groups: [],
      brands: [],
      sellers: [],
      unidentifiedCount: 0,
      buybox: { totalLooks: 0, unidentifiedLooks: 0 },
    };

    it('title survives as h1 with a breadcrumb', async () => {
      stubFetch({ [ROUTE]: { body: EMPTY } });
      render(<BrandSellersClient />);
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Markalarımı Kimler Satıyor' }),
      ).toBeTruthy();
      expect(screen.getByRole('navigation', { name: 'Konum' })).toBeTruthy();
    });

    it('period and marketplace are segmented filters that show their selection', async () => {
      // A clock that moves on every read, so an option value recomputed per render can never
      // equal the stored selection by luck.
      let t = 1_800_000_000_000;
      vi.spyOn(Date, 'now').mockImplementation(() => (t += 1000));
      stubFetch({ [ROUTE]: { body: EMPTY } });
      render(<BrandSellersClient />);
      await screen.findByRole('region', { name: 'Satıcılar' });
      expect(screen.getByRole('button', { name: /^Dönem:/ }).getAttribute('aria-haspopup')).toBe('dialog');
      vi.restoreAllMocks();
      expect(
        within(screen.getByRole('group', { name: 'Pazaryeri' })).getByRole('button', { name: 'Hepsiburada' }),
      ).toBeTruthy();
    });

    it('choosing a period re-fetches from that many days ago and keeps it pressed', async () => {
      // A 7/30/90 option is a day count; storing it as the start instant asked for data since
      // 1970 and left "Son 30 gün" pressed (user-guide review 2026-11-18).
      const NOW = 1_800_000_000_000;
      const spy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
      try {
        stubFetch({ [ROUTE]: { body: EMPTY } });
        render(<BrandSellersClient />);
        const trigger = await screen.findByRole('button', { name: /^Dönem:/ });
        fireEvent.click(trigger);
        fireEvent.click(screen.getByRole('button', { name: 'Son 1 Hafta' }));
        await waitFor(() =>
          expect(Number(lastRequestParam(ROUTE, 'sinceMs'))).toBe(bounds(recent(7, NOW)).sinceMs),
        );
        fireEvent.click(trigger);
        expect(screen.getByRole('button', { name: 'Son 1 Hafta' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByRole('button', { name: 'Son 1 Ay' }).getAttribute('aria-pressed')).toBe('false');
      } finally {
        spy.mockRestore();
      }
    });
  });
  /**
   * _Seçilenlerin kimliğini çöz_ and _Kimlikleri Excel'e aktar_ (2026-11-25, product owner).
   */
  describe('identities in bulk', () => {
    const seller = (sellerRef: string, sellerName: string) => ({
      marketplaceCode: 'trendyol',
      sellerRef,
      sellerName,
      groupId: null,
      groupName: null,
      operatorNote: null,
      productCount: 1,
      observationCount: 1,
      buyboxCount: 0,
      cheapestCount: 0,
      buyboxRate: 0,
      buyboxSharePct: 0,
      cheapestRate: 0,
      avgDeviationPct: null,
      verdict: null,
      minPrice: null,
      maxPrice: null,
      firstSeenAt: 0,
      lastSeenAt: 0,
    });
    const REPORT = {
      filters: { sinceMs: 0, untilMs: 1, marketplaceCode: null, watchedBrandId: null, groupId: null },
      groups: [],
      brands: [],
      sellers: [seller('111', 'Birinci'), seller('222', 'İkinci')],
      unidentifiedCount: 0,
      buybox: { totalLooks: 0, unidentifiedLooks: 0 },
    };

    describe('marketplace sorting', () => {
      const pair = (key: string, ty: number, hb: number) => [
        { ...seller(key + '1', key), autoKey: key, productCount: ty },
        { ...seller(key + '2', key + ' HB'), autoKey: key, marketplaceCode: 'hepsiburada', productCount: hb },
      ];
      async function show(sellers: unknown[]) {
        stubFetch({ [ROUTE]: { body: { ...REPORT, sellers } } });
        render(<BrandSellersClient />);
        return screen.findByRole('table', { name: 'Marka satıcıları' });
      }
      const rows = (table: HTMLElement) => Array.from(table.querySelectorAll('tbody tr'));
      const names = (table: HTMLElement) =>
        rows(table).map((row) => row.querySelector('[data-id="sellerName"] a')?.textContent);
      function choose(table: HTMLElement, label: string, option: string) {
        fireEvent.click(within(table).getByRole('button', { name: label + ' sırala' }));
        const menu = screen.getByRole('dialog', { name: label + ' sıralama ölçütü' });
        fireEvent.click(within(menu).getByRole('button', { name: option }));
      }
      it.each([
        ['Hepsiburada', 'Beta,Alfa,Tek', '8', 'Hepsiburada'],
        ['Trendyol', 'Alfa,Tek,Beta', '0', 'Trendyol'],
        ['En düşük değer', 'Alfa,Beta,Tek', '0', 'Trendyol'],
        ['En yüksek değer', 'Beta,Alfa,Tek', '8', 'Hepsiburada'],
      ])(
        'sorts the company by %s, marking the source without splitting stores',
        async (mode, order, value, market) => {
          const table = await show([
            ...pair('Alfa', 0, 8),
            ...pair('Beta', 12, 1),
            { ...seller('3', 'Tek'), productCount: 5 },
          ]);
          choose(table, 'Ürün', mode);
          expect(names(table).join(',')).toBe(order);
          const alpha = within(table).getByText('Alfa').closest('tr')!;
          const source = () => alpha.querySelector('[data-id="productCount"] [data-sort-source]');
          expect(source()?.textContent).toBe(value);
          expect(source()?.getAttribute('aria-label')).toContain(market);
          expect(source()?.getAttribute('data-market-tag')).toBe(market === 'Hepsiburada' ? 'HB' : 'TY');
          expect(table.querySelectorAll('[data-sort-source]')).toHaveLength(mode === 'Hepsiburada' ? 2 : 3);
          fireEvent.click(
            within(table).getByRole('button', {
              name: mode === 'En yüksek değer' ? 'Ürün artan sırala' : 'Ürün azalan sırala',
            }),
          );
          expect(names(table)).toEqual(
            mode === 'Hepsiburada' ? ['Alfa', 'Beta', 'Tek'] : order.split(',').reverse(),
          );
          expect(source()?.textContent).toBe(value);
          fireEvent.click(within(table).getByRole('button', { name: 'Satıcı adı sırala' }));
          expect(table.querySelector('[data-sort-source]')).toBeNull();
          expect(names(table)).toEqual(['Alfa', 'Beta', 'Tek']);
        },
      );
      it('sorts real timestamps, signed deviations, price bounds and status, skipping missing offers', async () => {
        const table = await show([
          {
            ...pair('Alfa', 1, 1)[0],
            minPrice: '12000',
            maxPrice: '90000',
            lastSeenAt: 10,
            avgDeviationPct: 1,
            presence: { status: 'unknown', offerCount: 0 },
          },
          {
            ...pair('Alfa', 1, 1)[1],
            minPrice: '900',
            maxPrice: '10200',
            lastSeenAt: 20,
            avgDeviationPct: -12,
            presence: { status: 'passive', offerCount: 0 },
          },
          {
            ...seller('3', 'Tek'),
            minPrice: '1000',
            maxPrice: '15000',
            lastSeenAt: 11,
            avgDeviationPct: null,
            presence: { status: 'active', offerCount: 4 },
          },
        ]);
        function selected(label: string, mode: string) {
          choose(table, label, mode);
          return within(table)
            .getByText('Alfa')
            .closest('tr')!
            .querySelector('[data-sort-source]')
            ?.getAttribute('aria-label');
        }
        expect(selected('Güncel teklif', 'Trendyol')).toBeUndefined();
        expect(names(table)).toEqual(['Tek', 'Alfa']);
        expect(selected('Güncel teklif', 'En düşük değer')).toContain('Hepsiburada');
        expect(selected('Durum', 'Alfabetik ilk')).toContain('Trendyol');
        expect(selected('Son görülme', 'En yeni tarih')).toContain('Hepsiburada');
        expect(selected('Piyasa sapması', 'En düşük değer')).toContain('Hepsiburada');
        expect(selected('Fiyat aralığı', 'En düşük fiyat')).toContain('Hepsiburada');
        expect(names(table)).toEqual(['Alfa', 'Tek']);
        expect(selected('Fiyat aralığı', 'En yüksek fiyat')).toContain('Trendyol');
        expect(names(table)).toEqual(['Tek', 'Alfa']);
        choose(table, 'Fiyat aralığı', 'Sıralamayı kaldır');
        expect(table.querySelector('[data-sort-source]')).toBeNull();
      });
    });

    it('filters current presence separately from period status and prevents inactive identity requests', async () => {
      stubFetch({
        [ROUTE]: {
          body: {
            ...REPORT,
            sellers: [
              {
                ...seller('111', 'Birinci'),
                presence: { status: 'active', offerCount: 1, lastOfferAt: 1200 },
              },
              {
                ...seller('222', 'İkinci'),
                presence: { status: 'passive', offerCount: 0, lastOfferAt: 1000 },
              },
            ],
          },
        },
      });
      render(<BrandSellersClient />);
      fireEvent.click(await screen.findByRole('button', { name: 'Pasif (1)' }));
      expect(await screen.findByText('İkinci')).toBeTruthy();
      expect(screen.queryByText('Birinci')).toBeNull();
      expect(
        screen.getByTitle('Güncel teklif doğrulanınca kimlik sorgulanabilir').hasAttribute('disabled'),
      ).toBe(true);
    });

    it('keeps linked storefronts together, filters new and unresolved stores and searches titles', async () => {
      stubFetch({
        [ROUTE]: {
          body: {
            ...REPORT,
            sellers: [
              {
                ...seller('1', 'Trendyol mağazası'),
                identity: { officialName: 'Ürün Gıda' },
                matchKind: 'tax',
                autoKey: 'vkn:1234567890',
              },
              {
                ...seller('2', 'HB mağazası'),
                marketplaceCode: 'hepsiburada',
                identity: { officialName: 'Ürün Gıda' },
                matchKind: 'tax',
                autoKey: 'vkn:1234567890',
              },
              { ...seller('3', 'Yeni Dükkan'), activity: { joined: true } },
            ],
          },
        },
      });
      render(<BrandSellersClient />);
      fireEvent.change(await screen.findByLabelText('Satıcı veya cari ara'), {
        target: { value: '  urun gida  ' },
      });
      expect(await screen.findByText('Ürün Gıda')).toBeTruthy();
      expect(screen.queryByText('Yeni Dükkan')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Yeni satıcılar\s*1/ }));
      expect(await screen.findByText('Yeni Dükkan')).toBeTruthy();
      expect(screen.queryByText('Ürün Gıda')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Kimliği eksik\s*1/ }));
      expect(screen.queryByText('Ürün Gıda')).toBeNull();
    });

    function postedBody(path: string): unknown {
      const call = vi
        .mocked(fetch)
        .mock.calls.find(
          (c) => String(c[0]).startsWith(path) && (c[1] as RequestInit | undefined)?.method === 'POST',
        );
      return call ? JSON.parse(String((call[1] as RequestInit).body)) : undefined;
    }

    it('ticked sellers are sent to the bulk route, and the screen says how many were queued', async () => {
      stubFetch({
        [ROUTE]: { body: REPORT },
        '/api/competitors/sellers/identity/bulk': {
          body: { ok: true, jobIds: ['j1'], queued: 1, alreadyResolved: 1, missing: 0 },
        },
      });
      render(<BrandSellersClient />);

      fireEvent.click(await screen.findByRole('checkbox', { name: 'Birinci seç' }));
      fireEvent.click(screen.getByRole('checkbox', { name: 'İkinci seç' }));
      expect(screen.getByText('2 satıcı seçildi')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Seçilenlerin kimliğini çöz' }));

      expect(await screen.findByText(/1 satıcının kimliği kuyruğa alındı/)).toBeTruthy();
      expect(screen.getByText(/1 satıcının kimliği zaten çözülmüştü/)).toBeTruthy();
      expect(postedBody('/api/competitors/sellers/identity/bulk')).toEqual({
        sellers: [
          { marketplaceCode: 'trendyol', sellerRef: '111' },
          { marketplaceCode: 'trendyol', sellerRef: '222' },
        ],
      });
    });

    // Review 2026-11-25 O9: nothing in the table said which sellers were already resolved.
    it('marks a seller whose identity is already resolved, naming the firm', async () => {
      stubFetch({
        [ROUTE]: {
          body: {
            ...REPORT,
            sellers: [
              {
                ...seller('111', 'Birinci'),
                identity: { officialName: 'BİRİNCİ TİCARET A.Ş.', resolvedAt: 1 },
              },
              seller('222', 'İkinci'),
            ],
          },
        },
      });
      render(<BrandSellersClient />);
      const resolved = await screen.findByRole('button', { name: '✓ Kimlik' });
      expect(resolved.getAttribute('title')).toContain('BİRİNCİ TİCARET A.Ş.');
      expect(screen.getAllByRole('button', { name: 'Kimlik' })).toHaveLength(1);
    });

    it('speaks of brands, plural, when no single brand is chosen', async () => {
      stubFetch({ [ROUTE]: { body: { ...REPORT, buybox: { totalLooks: 193, unidentifiedLooks: 0 } } } });
      render(<BrandSellersClient />);
      expect(await screen.findByText(/izlenen markaların/)).toBeTruthy();
    });

    it('the header box ticks every seller on this page', async () => {
      stubFetch({ [ROUTE]: { body: REPORT } });
      render(<BrandSellersClient />);

      fireEvent.click(await screen.findByRole('checkbox', { name: 'Bu sayfadaki satıcıları seç' }));

      expect(screen.getByText('2 satıcı seçildi')).toBeTruthy();
    });

    it('a refused selection shows the route’s own message', async () => {
      stubFetch({
        [ROUTE]: { body: REPORT },
        '/api/competitors/sellers/identity/bulk': {
          status: 409,
          body: { error: 'Seçili satıcılar için bir kimlik çözümü zaten kuyrukta veya çalışıyor.' },
        },
      });
      render(<BrandSellersClient />);

      fireEvent.click(await screen.findByRole('checkbox', { name: 'Birinci seç' }));
      fireEvent.click(screen.getByRole('button', { name: 'Seçilenlerin kimliğini çöz' }));

      expect(await screen.findByText(/zaten kuyrukta veya çalışıyor/)).toBeTruthy();
    });

    it('no identity resolved yet: says so instead of downloading an empty file', async () => {
      const csv = vi.spyOn(csvModule, 'downloadCsv').mockImplementation(() => undefined);
      stubFetch({
        [ROUTE]: { body: REPORT },
        '/api/competitors/sellers/identity/export': { body: { identities: [] } },
      });
      render(<BrandSellersClient />);

      fireEvent.click(await screen.findByRole('button', { name: "Kimlikleri Excel'e aktar" }));

      expect(await screen.findByText(/Henüz kimliği çözülmüş satıcı yok/)).toBeTruthy();
      expect(csv).not.toHaveBeenCalled();
      csv.mockRestore();
    });

    it('exports the stored identities as a CSV with Turkish headers', async () => {
      const csv = vi.spyOn(csvModule, 'downloadCsv').mockImplementation(() => undefined);
      stubFetch({
        [ROUTE]: { body: REPORT },
        '/api/competitors/sellers/identity/export': {
          body: {
            identities: [
              {
                marketplaceCode: 'trendyol',
                sellerRef: '111',
                sellerName: 'Birinci',
                officialName: 'Birinci Ticaret Ltd. Şti.',
                taxNumber: '1234567890',
                taxOffice: 'Kadıköy',
                registeredEmailAddress: 'birinci@hs01.kep.tr',
                address: 'Moda Cd. 1',
                cityName: 'İstanbul',
                countryName: 'Türkiye',
                sourceUrl: 'https://www.trendyol.com/x',
                resolvedAt: 0,
              },
            ],
          },
        },
      });
      render(<BrandSellersClient />);

      fireEvent.click(await screen.findByRole('button', { name: "Kimlikleri Excel'e aktar" }));

      await waitFor(() => expect(csv).toHaveBeenCalled());
      const [filename, rows] = csv.mock.calls[0]!;
      expect(filename).toBe('satici-kimlikleri.csv');
      expect(rows[0]).toMatchObject({
        Satıcı: 'Birinci',
        'Satıcı Kodu': '111',
        'Ticari Unvan': 'Birinci Ticaret Ltd. Şti.',
        'Vergi / TC No': '1234567890',
        'Vergi Dairesi': 'Kadıköy',
        'KEP Adresi': 'birinci@hs01.kep.tr',
        Şehir: 'İstanbul',
      });
      csv.mockRestore();
    });
  });
});
