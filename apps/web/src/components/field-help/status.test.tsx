import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { DashboardClient } from '@/app/dashboard-client';
import { stubFetch } from '@/test-utils';

afterEach(cleanup);

it('keeps service status and automatic jobs separate on the brand installation', async () => {
  stubFetch({
    '/api/dashboard': {
      body: {
        modules: { brand: true, seller: false },
        systemPaused: false,
        globalKillSwitchEngaged: true,
        marketplaces: [{ code: 'trendyol', enabled: true, automationEnabled: true, displayName: 'Trendyol' }],
        phaseDistribution: {},
        recentDecisions: [],
        recentEvents: [],
        alerts: [],
        brandAudit: null,
        competitorAlerts: { open: 0, coverage: [], staleMarketplaces: [] },
      },
    },
    '/api/health': {
      body: {
        status: 'ok',
        database: { configured: true, reachable: true },
        worker: { running: true },
        warnings: [],
      },
    },
    '/api/jobs': { body: { jobs: [{ enabled: false }, { enabled: false }] } },
  });
  render(<DashboardClient systemStatus />);
  expect(await screen.findByText('Arka plan hizmeti çalışıyor')).toBeTruthy();
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  expect(screen.getByRole('heading', { level: 1, name: 'Sistem Durumu' })).toBeTruthy();
  expect(screen.getByRole('link', { name: /0 açık, 2 kapalı/ }).getAttribute('href')).toBe('/jobs');
  expect(screen.queryByText(/Fiyat gönderimi/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Sistem Durumu hakkında bilgi' }));
  expect(screen.getByRole('tooltip').textContent).toContain('zamanlı işler kapalı olabilir');
});

it('keeps service failures visible and offers a retry', async () => {
  stubFetch({
    '/api/dashboard': { reject: new Error('offline') },
    '/api/health': { reject: new Error('offline') },
    '/api/jobs': { reject: new Error('offline') },
  });
  render(<DashboardClient systemStatus />);
  expect(await screen.findByText('Sistem durumu yüklenemedi')).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Tekrar dene' })).toBeTruthy();
});
