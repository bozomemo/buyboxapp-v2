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

it('starts both tables on row 3, with labelled product code and no stray notes', async () => {
  const zip = await JSZip.loadAsync(await workbook([day]));
  const xml = async (path: string) => zip.file('xl/' + path + '.xml')!.async('string');
  const strings = await xml('sharedStrings');
  expect(strings).not.toMatch(/Paylar 24 saat|Son başarılı gözlem|Özete dön|detayı aç/);
  expect(strings).toContain('Ürün kodu');
  expect(strings).toContain(card.barcode);
  const summary = await xml('worksheets/sheet1');
  expect(summary).toContain('ref="A3" location="&apos;01 · Trendyol&apos;!A1"');
  const s = await xml('worksheets/sheet2');
  expect(s).toContain('ref="A1" location="&apos;Özet&apos;!A3"');
  expect(s).toContain('ySplit="2"');
  expect(s).toMatch(/<c r="I1"[^>]*><v>2100<\/v>/);
  expect(s).toMatch(/<row r="2"[^>]*><c r="A2"/);
  expect(s).toMatch(/<c r="B3"[^>]*><v>1840<\/v>/);
  expect(s).not.toContain('r="G2"');
  const pie = await xml('charts/c1_0');
  expect(pie).toContain("'01 · Trendyol'!$H$3:$H$6");
  expect(pie).toContain('$I$3:$I$6');
  expect(pie).toContain('Teklif / veri yok');
  expect(await xml('charts/c1_1')).toContain('$B$3:$B$6');
});
it('retains days, handles no offers, and escapes seller names in native chart labels', async () => {
  const d = summarize(card, [{ ...moves[0]!, at: start, name: 'Zoo & <Co>' }], date, start + 86400000);
  const next = summarize(card, [], '2026-12-21', start + 2 * 86400000);
  const zip = await JSZip.loadAsync(await workbook([d, next]));
  expect(await zip.file('xl/sharedStrings.xml')!.async('string')).toContain('20.12.2026  –  21.12.2026');
  expect(await zip.file('xl/charts/c1_0.xml')!.async('string')).toContain('Zoo &amp; &lt;Co&gt;');
  expect(await zip.file('xl/charts/c1_1.xml')!.async('string')).toContain('$A$3:$A$3');
  expect(await zip.file('xl/charts/c2_0.xml')!.async('string')).toContain('Teklif / veri yok');
  expect(zip.file('xl/charts/c2_1.xml')).toBeNull();
});
