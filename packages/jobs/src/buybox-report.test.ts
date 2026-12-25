import { it, expect } from 'vitest';
import JSZip from 'jszip';
import { summarize, workbook } from './buybox-report.js';
const date = '2026-12-20',
  start = Date.parse(date + 'T00:00:00+03:00');
const card = {
  id: '1',
  market: 'Trendyol',
  name: 'Indoor Entry · Örnek',
  barcode: '0000000000001',
  psf: 2100,
  ref: 'DEMO',
};
const moves = [
  ['00:15', 'Zoo', 1840],
  ['02:30', 'Zoo', 1840],
  ['09:15', 'Yakamoz', 1800],
  ['14:52', 'Bikoşu Mama', 1900],
  ['21:45', 'Zoo', 1850],
].map(([time, name, price]) => ({
  id: '1',
  at: Date.parse(date + 'T' + time + ':00+03:00'),
  seller: String(name),
  name: String(name),
  identity: name + ' Demo Ltd.',
  price: Number(price),
}));
const day = summarize(card, moves, date, start + 86400000);
it('combines seller intervals, keeping changes and price shares separate', () => {
  expect(day.moves).toHaveLength(4);
  expect(day.sellers[0]).toMatchObject({ name: 'Zoo', share: 0.46875, price: 1840, priceShare: 0.375 });
  expect(day.min).toBe(1800);
  expect(day.unknown).toBeCloseTo(15 / 1440);
});
it('clips at midnight, groups repeated prices and stops on no offers', () => {
  const a = moves[0]!;
  const d = summarize(
    card,
    [
      { ...a, at: start - 1 },
      { ...a, at: start + 3600000, price: 2000 },
      { ...a, at: start + 7200000 },
      { ...a, at: start + 10800000, seller: null, name: null, price: null },
    ],
    date,
    start + 86400000,
  );
  expect(d.moves).toHaveLength(4);
  expect(d.sellers[0]?.priceShare).toBeCloseTo(2 / 24);
  expect(d.unknown).toBeCloseTo(21 / 24);
});
it('exports linked summary, pie and price chart', async () => {
  const zip = await JSZip.loadAsync(await workbook([day]));
  expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('hyperlink');
  expect(await zip.file('xl/charts/c1_0.xml')!.async('string')).toContain('pieChart');
  expect(await zip.file('xl/charts/c1_1.xml')!.async('string')).toContain('lineChart');
});
