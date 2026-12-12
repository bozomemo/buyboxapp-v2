import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { NO_PERMISSION_TITLE, PermissionsProvider } from '@/lib/permissions';
import { lastRequestParam, stubFetch } from '@/test-utils';
import { JobsClient } from './jobs-client';

/**
 * Smoke test for `/jobs` (doc 15 §6, Phase 2.1). Shape copied from `dashboard-client.test.tsx`
 * (Phase 1c's reference): one `fetch` stub per case, one stable phrase asserted per case, no
 * snapshots, no assertions on layout or class names.
 *
 * `JobsClient` fetches four routes on mount: `/api/jobs` (the overview that gates the loading /
 * error split), `/api/jobs/scrape-rate`, `/api/settings/marketplaces`, and `/api/jobs/run-history`
 * (from the `historyFilter` effect, which also runs on mount). All four are stubbed in every case
 * — `stubFetch` rejects loudly on an unmatched path rather than hanging, so a missing route here
 * would fail fast rather than silently.
 */

afterEach(() => cleanup());

const EMPTY_SIDE_ROUTES = {
  '/api/jobs/scrape-rate': { body: { rates: [] } },
  '/api/settings/marketplaces': { body: { marketplaces: [] } },
  '/api/jobs/run-history': { body: { runs: [], limit: 200 } },
};

describe('JobsClient', () => {
  it('loading: shows the loading message and does not crash', async () => {
    stubFetch({
      '/api/jobs': { pending: true },
      ...EMPTY_SIDE_ROUTES,
    });

    render(<JobsClient />);

    expect(await screen.findByText('İşler yükleniyor…')).toBeTruthy();
  });

  it('error: shows the failure message and a retry button', async () => {
    stubFetch({
      '/api/jobs': { reject: new Error('network down') },
      ...EMPTY_SIDE_ROUTES,
    });

    render(<JobsClient />);

    expect(await screen.findByText('network down')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tekrar dene' })).toBeTruthy();
  });

  it('empty: shows the empty-state sentence, not a bare blank', async () => {
    stubFetch({
      '/api/jobs': {
        body: {
          jobs: [],
          scheduler: { running: true, systemPaused: false },
          queueDepth: {},
          claimed: [],
          circuitBreakers: [],
        },
      },
      ...EMPTY_SIDE_ROUTES,
    });

    render(<JobsClient />);

    expect(
      await screen.findByText(
        "Bir işi yukarıdan Çalıştır'a basarak başlatabilir ya da zamanlanmış ilk çalışmayı bekleyebilirsiniz.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('Hiç tetiklenmedi.')).toBeTruthy();
  });

  it('populated: shows a job row and its last-run outcome', async () => {
    const now = Date.now();
    stubFetch({
      '/api/jobs': {
        body: {
          jobs: [
            {
              jobName: 'ImportListings',
              label: 'İlan İçe Aktarma',
              cadenceMs: 60_000,
              liveCadenceMs: 60_000,
              pendingRestart: false,
              isCadenceOverride: false,
              defaultCadenceMs: 60_000,
              perMarketplace: false,
              defaultPayload: {},
              enabled: true,
              nextRunAt: now + 60_000,
              queued: false,
              activeRun: null,
              lastRun: {
                id: 'run-1',
                startedAt: now - 120_000,
                finishedAt: now - 110_000,
                state: 'failed',
                itemsTotal: 10,
                itemsOk: 4,
                itemsFailed: 6,
                error: 'HTTP 500',
              },
            },
          ],
          scheduler: { running: true, systemPaused: false },
          queueDepth: { ready: 0, locked: 0, done: 3, failed: 1 },
          claimed: [],
          circuitBreakers: [],
        },
      },
      ...EMPTY_SIDE_ROUTES,
    });

    render(<JobsClient />);

    // The job name appears both in the catalogue row and the history filter's <option>.
    expect((await screen.findAllByText('İlan İçe Aktarma')).length).toBeGreaterThan(0);
    // The raw `job_runs.state` ('failed') must not reach the screen — only its Turkish label.
    expect(screen.getAllByText('Başarısız').length).toBeGreaterThan(0);
    // The queue depth showed its raw states, 'ready', 'locked', 'done', 'failed' (2026-11-19).
    for (const raw of ['ready', 'locked', 'done', 'failed']) expect(screen.queryByText(raw)).toBeNull();
    expect(screen.getByText('Sırada')).toBeTruthy();
    expect(screen.getByText('Alındı')).toBeTruthy();
  });

  // doc 17 §1.3: a brand-only install's catalogue opened on nine price jobs it never runs.
  it('keeps a disabled module’s jobs out of the catalogue until asked', async () => {
    const job = (jobName: string, label: string, moduleDisabled: boolean) => ({
      jobName,
      label,
      module: moduleDisabled ? 'seller' : 'brand',
      moduleDisabled,
      cadenceMs: null,
      liveCadenceMs: null,
      pendingRestart: false,
      isCadenceOverride: false,
      defaultCadenceMs: null,
      perMarketplace: false,
      defaultPayload: {},
      enabled: true,
      nextRunAt: null,
      queued: false,
      activeRun: null,
      lastRun: null,
    });
    stubFetch({
      '/api/jobs': {
        body: {
          jobs: [
            job('Reprice', 'Yeniden Fiyatlandırma', true),
            job('SweepBrandCatalogue', 'Marka Kataloğu', false),
          ],
          scheduler: { running: true, systemPaused: false },
          queueDepth: { ready: 0, locked: 0, done: 0, failed: 0 },
          claimed: [],
          circuitBreakers: [],
        },
      },
      ...EMPTY_SIDE_ROUTES,
    });

    render(<JobsClient />);

    // Labels also fill the run-history filter's <option>s; only a catalogue cell counts.
    const inCatalogue = (label: string) => screen.queryAllByText(label).some((el) => el.tagName === 'TD');
    await screen.findByText('Kapalı modüllerin 1 işi gizli — göster');
    expect(inCatalogue('Marka Kataloğu')).toBe(true);
    expect(inCatalogue('Yeniden Fiyatlandırma')).toBe(false);

    screen.getByText('Kapalı modüllerin 1 işi gizli — göster').click();
    expect(await screen.findByText('Modül kapalı')).toBeTruthy();
    expect(inCatalogue('Yeniden Fiyatlandırma')).toBe(true);
  });

  // Redesign phase 3 (plan 2026-11-03-ui-redesign-phase-3-rest, Review Focus 1 and 4): the run
  // button's guards survive its move into the kit `Button`.
  const catalogue = (queued: boolean) => ({
    '/api/jobs': {
      body: {
        jobs: [
          {
            jobName: 'SweepBrandCatalogue',
            label: 'Marka Kataloğu',
            module: 'brand',
            moduleDisabled: false,
            cadenceMs: null,
            liveCadenceMs: null,
            pendingRestart: false,
            isCadenceOverride: false,
            defaultCadenceMs: null,
            perMarketplace: false,
            defaultPayload: {},
            enabled: true,
            nextRunAt: null,
            queued,
            activeRun: null,
            lastRun: null,
          },
        ],
        scheduler: { running: true, systemPaused: false },
        queueDepth: { ready: queued ? 1 : 0, locked: 0, done: 0, failed: 0 },
        claimed: [],
        circuitBreakers: [],
      },
    },
    ...EMPTY_SIDE_ROUTES,
  });

  it('per-marketplace select is as tall as the row buttons', async () => {
    const routes = catalogue(false);
    routes['/api/jobs'].body.jobs[0]!.perMarketplace = true;
    stubFetch({
      ...routes,
      '/api/settings/marketplaces': { body: { marketplaces: [{ code: 'trendyol', displayName: 'Trendyol', enabled: true }] } },
    });
    render(<JobsClient />);
    const select = await screen.findByRole('combobox', { name: 'Marka Kataloğu pazaryeri' });
    expect(select.className).toContain('h-8!');
  });

  it('scrape-rate inputs say which marketplace and field they set', async () => {
    stubFetch({
      ...catalogue(false),
      '/api/jobs/scrape-rate': {
        body: {
          rates: [
            {
              marketplaceCode: 'trendyol',
              requestsPerMinute: 6,
              burst: 2,
              requestTimeoutMs: 30_000,
              isOverride: false,
              default: { requestsPerMinute: 6, burst: 2, requestTimeoutMs: 30_000 },
            },
          ],
        },
      },
    });
    render(<JobsClient />);
    // Behind a closed <details>, so by label rather than by role.
    expect(await screen.findByLabelText('Trendyol istek/dakika')).toBeTruthy();
    expect(screen.getByLabelText('Trendyol patlama')).toBeTruthy();
    expect(screen.getByLabelText('Trendyol zaman aşımı (sn)')).toBeTruthy();
  });

  it('run now stays disabled while queued', async () => {
    stubFetch(catalogue(true));

    render(<JobsClient />);

    const run = await screen.findByRole('button', { name: 'Kuyruğa alındı' });
    expect((run as HTMLButtonElement).disabled).toBe(true);
    expect(run.className).toContain('h-8');
  });

  it('keeps permission gating', async () => {
    stubFetch({ ...catalogue(false), '/api/auth/me': { body: { user: { permissions: ['view'] } } } });

    render(
      <PermissionsProvider>
        <JobsClient />
      </PermissionsProvider>,
    );

    await waitFor(() => expect(screen.getByRole('button', { name: 'Çalıştır' }).getAttribute('title')).toBe(NO_PERMISSION_TITLE));
    const run = screen.getByRole('button', { name: 'Çalıştır' }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    expect(run.className).toContain('h-8');
  });

  // Auto-update spec §5.2: an update holding pricing must be named as the reason nothing runs,
  // not left to look like a stalled scheduler.
  it('names an update in progress as the reason nothing runs', async () => {
    stubFetch({
      '/api/jobs': {
        body: {
          jobs: [],
          scheduler: { running: true, systemPaused: false, lastTickOutcome: 'update-hold', msSinceLastTick: 1000 },
          queueDepth: {},
          claimed: [],
          circuitBreakers: [],
        },
      },
      ...EMPTY_SIDE_ROUTES,
    });

    render(<JobsClient />);

    // Review I1: true both while an update runs and after a rollback failed and left the hold.
    expect(
      await screen.findByText(
        'Güncelleme nedeniyle fiyat işleri duraklatıldı. Bir güncelleme sürmüyorsa Ayarlar > Güncelleme ekranına bakın.',
      ),
    ).toBeTruthy();
  });
});

// Review 2026-11-25 O12.
describe('run history', () => {
  const now = Date.now();
  const JOB = {
    jobName: 'ImportListings', label: 'İlan İçe Aktarma', cadenceMs: 86_400_000, liveCadenceMs: 86_400_000,
    pendingRestart: false, isCadenceOverride: false, defaultCadenceMs: 86_400_000, perMarketplace: false,
    defaultPayload: {}, enabled: true, nextRunAt: now + 60_000, queued: false, activeRun: null, lastRun: null,
  };
  function setup(result = { jobName: 'ImportListings', itemsOk: 3, itemsFailed: 0 }) {
    stubFetch({
      '/api/jobs': {
        body: {
          jobs: [JOB],
          scheduler: { running: true, systemPaused: false },
          queueDepth: {},
          claimed: [],
          circuitBreakers: [],
        },
      },
      ...EMPTY_SIDE_ROUTES,
      '/api/jobs/run-history': {
        body: {
          runs: [
            { id: 'r1', ...result, startedAt: now - 84_900, finishedAt: now, state: 'completed', itemsTotal: 3, error: null, correlationId: 'c' },
          ],
          limit: 200,
        },
      },
    });
    render(<JobsClient />);
  }

  it('names a completed run in Turkish and its duration in minutes and seconds', async () => {
    setup();
    const table = await screen.findByRole('table', { name: 'Çalışma geçmişi' });
    await within(table).findByText('Tamamlandı');
    expect(within(table).queryByText('completed')).toBeNull();
    expect(within(table).getByText('1dk 24sn')).toBeTruthy();
  });

  it.each([
    ['ResolveSellerIdentity', 0, 3, 'Tüm kayıtlar başarısız'],
    ['ResolveSellerIdentity', 2, 1, 'Hatalarla tamamlandı'],
    ['DeliverNotifications', 0, 0, '3 bildirim bekliyor'],
    ['DeliverNotifications', 1, 1, 'Hatalarla tamamlandı · 1 bekliyor'],
    ['SweepTrackedProducts', 1, 0, 'Tamamlandı'],
  ] as const)('shows %s item results (%i ok, %i failed)', async (jobName, itemsOk, itemsFailed, expected) => {
    setup({ jobName, itemsOk, itemsFailed });
    const table = await screen.findByRole('table', { name: 'Çalışma geçmişi' });
    expect(await within(table).findByText(expected)).toBeTruthy();
  });

  it('hides runs that had nothing to do, unless asked', async () => {
    setup();
    await screen.findByRole('table', { name: 'Çalışma geçmişi' });
    await waitFor(() => expect(lastRequestParam('/api/jobs/run-history', 'hideEmpty')).toBe('true'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Boş çalışmaları gizle' }));
    await waitFor(() => expect(lastRequestParam('/api/jobs/run-history', 'hideEmpty')).toBeNull());
  });

  it('reads a cadence in seconds back as a period', async () => {
    setup();
    expect(await screen.findByText('= 1 günde bir')).toBeTruthy();
  });
});
