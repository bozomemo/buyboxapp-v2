import { recent, bounds } from '@/components/brand-date/dates';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lastRequestParam, stubFetch } from '@/test-utils';
import { FindingsClient } from './findings-client';

/**
 * Smoke test for `/watched-brands/findings` (doc 15 §6, Phase 2.4). Shape copied from
 * `alerts-client.test.tsx` (Phase 2.3, itself copied from the Phase 1c dashboard reference): one
 * `fetch` stub per case, one stable phrase asserted per case, no snapshots, no assertions on
 * layout or class names.
 *
 * `FindingsClient` fetches exactly one route on mount: `/api/brand-reports/findings`. The evidence
 * panel fetches `/api/brand-reports/evidence` only once an operator opens a finding's "Kanıt", so
 * it needs no stub here.
 */

afterEach(() => cleanup());

const THRESHOLDS = {
  belowMarketPct: 20,
  deepDiscountPct: 30,
  deepDiscountContrastPct: 10,
  undercutSharePct: 60,
  undercutMinProducts: 3,
  newSellerDays: 14,
  minObservations: 5,
  referenceBelowPct: 2,
  unrelatedCategoryMaxSharePct: 5,
  unrelatedCategoryMaxProducts: 3,
};

const BRAND = { id: 'brand-1', groupId: 'group-1', label: 'Örnek Marka', marketplaceCode: 'trendyol' };

const CATALOGUE = {
  groups: [{ id: 'group-1', name: 'Örnek Grup' }],
  brands: [BRAND],
  thresholds: THRESHOLDS,
  thresholdsAreDefault: true,
};

describe('FindingsClient', () => {
  it('loading: shows the loading message and does not crash', async () => {
    stubFetch({ '/api/brand-reports/findings': { pending: true } });

    render(<FindingsClient />);

    expect(await screen.findByText('Bulgular yükleniyor…')).toBeTruthy();
  });

  it('error: shows the failure message and a retry button', async () => {
    stubFetch({ '/api/brand-reports/findings': { reject: new Error('network down') } });

    render(<FindingsClient />);

    expect(await screen.findByText('network down')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeTruthy();
  });

  it('empty: shows the empty-state sentence, not a bare blank', async () => {
    stubFetch({
      '/api/brand-reports/findings': {
        body: {
          ...CATALOGUE,
          brand: BRAND,
          needsBrand: false,
          findings: [],
          notificationsConfigured: true,
          filters: { sinceMs: Date.now() - 1000, untilMs: Date.now() },
          context: {
            hasAuthorisedList: true,
            sellerCount: 4,
            productCount: 10,
            truncatedDeviations: false,
            truncatedDisagreements: false,
            disagreementTotal: 0,
          },
        },
      },
    });

    render(<FindingsClient />);

    expect(await screen.findByText('Bu dönemde ve bu eşiklerle bulgu yok.')).toBeTruthy();
    expect(
      screen.getByText('Dönemi değiştirin veya fiyat ve satıcı eşiklerini gözden geçirin.'),
    ).toBeTruthy();
  });

  it('populated: shows a finding and its stated/measured group', async () => {
    const now = Date.now();
    stubFetch({
      '/api/brand-reports/findings': {
        body: {
          ...CATALOGUE,
          brand: BRAND,
          needsBrand: false,
          findings: [
            {
              id: 'finding-1',
              kind: 'blockedSellerPresent',
              basis: 'stated',
              subject: {
                kind: 'seller',
                marketplaceCode: 'trendyol',
                sellerRef: 'seller-1',
                name: 'Yasaklı Satıcı A.Ş.',
              },
              thresholdKey: null,
              magnitude: 1,
              productCount: 3,
              lastSeenAt: now - 3_600_000,
              note: null,
              openedAt: now - 86_400_000,
              notifiedAt: null,
            },
          ],
          notificationsConfigured: true,
          filters: { sinceMs: now - 1000, untilMs: now },
          context: {
            hasAuthorisedList: true,
            sellerCount: 4,
            productCount: 10,
            truncatedDeviations: false,
            truncatedDisagreements: false,
            disagreementTotal: 0,
          },
        },
      },
    });

    render(<FindingsClient />);

    // The finding's kind and subject, in Turkish; the raw `kind`/`basis` enum values must not
    // reach the screen as their own words.
    expect(await screen.findByText('Yasaklı satıcı satışta')).toBeTruthy();
    expect(screen.getByText('Yasaklı Satıcı A.Ş.')).toBeTruthy();
    // "Kesin bilgi" appears both as the finding's badge and as the group heading it now sits
    // under (doc 15 §6, 2.4: the stated/measured split was implicit in sort order before).
    expect(screen.getAllByText('Kesin bilgi', { exact: false }).length).toBeGreaterThan(0);
  });

  describe('redesign (plan 2026-11-03 phase 2, Task 4)', () => {
    function populated() {
      const now = Date.now();
      stubFetch({
        '/api/brand-reports/findings': {
          body: {
            ...CATALOGUE,
            brand: BRAND,
            needsBrand: false,
            findings: [
              {
                id: 'finding-1',
                kind: 'blockedSellerPresent',
                basis: 'stated',
                subject: { kind: 'seller', marketplaceCode: 'trendyol', sellerRef: 'seller-1', name: 'Yasaklı Satıcı A.Ş.' },
                thresholdKey: null,
                magnitude: 1,
                productCount: 3,
                lastSeenAt: now - 3_600_000,
                note: null,
                openedAt: now - 86_400_000,
                notifiedAt: null,
              },
            ],
            notificationsConfigured: true,
            filters: { sinceMs: now - 1000, untilMs: now },
            context: { hasAuthorisedList: true, sellerCount: 4, productCount: 10, truncatedDeviations: false, truncatedDisagreements: false, disagreementTotal: 0 },
          },
        },
      });
      render(<FindingsClient />);
    }

    // Review 2026-11-25 O2: every kind started on and a click hid it — the opposite of what an
    // operator expects from a chip. A kind chip now shows only that kind; "Tümü" brings all back.
    it('a kind chip shows only that kind, and Tümü brings all back', async () => {
      populated();
      const all = await screen.findByRole('button', { name: /Tümü · 1/ });
      const toggle = screen.getByRole('button', { name: /Yasaklı satıcı satışta · 1/ });
      expect(all.getAttribute('aria-pressed')).toBe('true');
      expect(toggle.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-pressed')).toBe('true');
      expect(all.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(all);
      expect(all.getAttribute('aria-pressed')).toBe('true');
      // Button draws `rounded-lg`; a same-property override needs `!` to win in Tailwind v4.
      expect(toggle.className).toContain('rounded-full!');
    });

    it('period is a segmented filter that shows its selection', async () => {
      // A clock that moves on every read, so an option value recomputed per render can never
      // equal the stored selection by luck.
      let t = 1_800_000_000_000;
      vi.spyOn(Date, 'now').mockImplementation(() => (t += 1000));
      populated();
      const trigger = await screen.findByRole('button', { name: /^Dönem:/ });
      fireEvent.click(trigger);
      expect(screen.getByLabelText('Başlangıç').getAttribute('value')).toBe(recent().from);
      vi.restoreAllMocks();
    });

    it('choosing a period re-fetches from that many days ago and keeps it pressed', async () => {
      // A 7/30/90 option is a day count; storing it as the start instant asked for data since
      // 1970 and left "Son 30 gün" pressed (user-guide review 2026-11-18).
      const NOW = 1_800_000_000_000;
      const spy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
      try {
        populated();
        const trigger = await screen.findByRole('button', { name: /^Dönem:/ });
      fireEvent.click(trigger);
        fireEvent.click(screen.getByRole('button', { name: 'Son 1 Hafta' }));
        const route = '/api/brand-reports/findings';
        await waitFor(() => expect(Number(lastRequestParam(route, 'sinceMs'))).toBe(bounds(recent(7,NOW)).sinceMs));
        fireEvent.click(trigger);
        expect(screen.getByRole('button', { name: 'Son 1 Hafta' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByRole('button', { name: 'Son 1 Ay' }).getAttribute('aria-pressed')).toBe('false');
      } finally {
        spy.mockRestore();
      }
    });

    it('summary is a stat row', async () => {
      populated();
      const row = await screen.findByTestId('findings-stats');
      expect(row.className).toContain('grid-cols-2');
      expect(within(row).getByText('Bulgu')).toBeTruthy();
      expect(within(row).getByText('Satıcı')).toBeTruthy();
    });
  });
});

/**
 * The thresholds were `type="number"` fields read with `Number()`: in a dot-decimal browser
 * "2,5" became 25, and an emptied field 0 (2026-11-19 walkthrough).
 */
describe('FindingsClient thresholds', () => {
  const REPORT = {
    ...CATALOGUE,
    brand: BRAND,
    needsBrand: false,
    findings: [],
    notificationsConfigured: true,
    filters: { sinceMs: 0, untilMs: 1 },
    context: {
      hasAuthorisedList: true,
      sellerCount: 0,
      productCount: 0,
      truncatedDeviations: false,
      truncatedDisagreements: false,
      disagreementTotal: 0,
    },
  };

  function postedThresholds(): unknown[] {
    return vi
      .mocked(fetch)
      .mock.calls.filter((c) => String(c[0]).startsWith('/api/brand-reports/thresholds'))
      .map((c) => JSON.parse(String((c[1] as RequestInit).body)));
  }

  async function openThresholds() {
    stubFetch({
      '/api/brand-reports/findings': { body: REPORT },
      '/api/brand-reports/thresholds': { body: { ok: true } },
    });
    render(<FindingsClient />);
    (await screen.findByRole('button', { name: 'Eşikler' })).click();
    return screen.findByLabelText('Tavsiye fiyat toleransı');
  }

  it('reads "2,5" as 2.5', async () => {
    const input = await openThresholds();
    fireEvent.change(input, { target: { value: '2,5' } });
    screen.getByRole('button', { name: 'Kaydet ve yeniden hesapla' }).click();
    await waitFor(() => expect(postedThresholds()).toEqual([expect.objectContaining({ referenceBelowPct: 2.5 })]));
  });

  it('does not send an emptied field', async () => {
    const input = await openThresholds();
    fireEvent.change(input, { target: { value: '' } });
    screen.getByRole('button', { name: 'Kaydet ve yeniden hesapla' }).click();
    expect(await screen.findByText(/Tavsiye fiyat toleransı.*sayı olmalı/)).toBeTruthy();
    expect(postedThresholds()).toEqual([]);
  });

  it('does not name an internal table', async () => {
    await openThresholds();
    expect(screen.queryByText(/settings_audit/)).toBeNull();
  });
});

// Review 2026-11-25 O1: one authorised seller turned the other 109 into 109 separate cards.
describe('not on the authorised list', () => {
  it('collapses many such sellers into one summary table', async () => {
    const now = Date.now();
    const findings = Array.from({ length: 5 }, (_, i) => ({
      id: `na-${i}`,
      kind: 'notOnAuthorisedList',
      basis: 'stated',
      subject: { kind: 'seller', marketplaceCode: 'trendyol', sellerRef: `s${i}`, name: `Satıcı ${i}` },
      thresholdKey: null,
      magnitude: 1,
      productCount: i + 1,
      lastSeenAt: now,
      note: null,
      openedAt: now,
      notifiedAt: null,
    }));
    stubFetch({
      '/api/brand-reports/findings': {
        body: {
          ...CATALOGUE,
          brand: BRAND,
          needsBrand: false,
          findings,
          notificationsConfigured: true,
          filters: { sinceMs: now - 1000, untilMs: now },
          context: { hasAuthorisedList: true, sellerCount: 6, productCount: 10, truncatedDeviations: false, truncatedDisagreements: false, disagreementTotal: 0 },
        },
      },
    });
    render(<FindingsClient />);
    const summary = await screen.findByRole('region', { name: /5 satıcı yetkili listesinde yok/ });
    await vi.waitFor(() => expect(within(summary).getAllByRole('row')).toHaveLength(6));
    expect(within(summary).getByRole('link', { name: /Satıcı Politikası/ }).getAttribute('href')).toBe(
      '/watched-brands/policy',
    );
    expect(screen.queryAllByText('Yetkili listesinde yok', { selector: 'span.font-medium' })).toHaveLength(0);
  });
});
