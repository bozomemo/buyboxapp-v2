import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { recent } from '@/components/brand-date/dates';
import Report from './report';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const open = 'Tek seferlik e-posta gönder';
const daily = 'daily@example.invalid';
const days = [
  {
    card: { id: 'a', psf: null, ref: 'test', barcode: null, name: 'Acana', market: 'trendyol' },
    date: '2026-01-01',
    moves: [],
    sellers: [],
    min: null,
    unknown: 1,
  },
];
it('uses the displayed range and one recipient, locks duplicate submits and leaves the daily address unchanged', async () => {
  let finish!: (r: Response) => void;
  const sent = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const fetchMock = vi.fn(async (_url: string, options?: RequestInit) =>
    options ? sent : Response.json({ days, recipient: daily }),
  );
  vi.stubGlobal('fetch', fetchMock);
  render(<Report />);
  await screen.findByText(open);
  fireEvent.click(screen.getByRole('button', { name: /Dönem:/ }));
  fireEvent.click(screen.getByText('Son 3 Gün'));
  fireEvent.click(await screen.findByText(open));
  const field = screen.getByLabelText('Tek seferlik alıcı') as HTMLInputElement;
  expect(field.value).toBe('');
  fireEvent.change(field, { target: { value: 'once@example.invalid' } });
  fireEvent.click(screen.getByText('Şimdi gönder'));
  fireEvent.submit(field.form!);
  const sends = fetchMock.mock.calls.filter(([url]) => url.endsWith('/send'));
  expect(sends).toHaveLength(1);
  expect(JSON.parse(String(sends[0]![1]?.body))).toEqual({
    ...recent(3),
    cards: ['a'],
    recipient: 'once@example.invalid',
  });
  finish(Response.json({ ok: true }));
  await screen.findByRole('status');
  expect(screen.getByDisplayValue(daily)).toBeTruthy();
  expect(fetchMock.mock.calls.filter(([, init]) => init?.method)).toHaveLength(1);
});
it('does not show the send action for an empty report', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ days: [], recipient: null })),
  );
  render(<Report />);
  await screen.findByText(/İlanlar’da ürünleri/);
  expect(screen.queryByText(open)).toBeNull();
});
