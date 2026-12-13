import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DateFilter } from './date-filter';
import { bounds, isRange, recent } from './dates';
afterEach(cleanup);
it('uses inclusive Istanbul days across the UTC date boundary', () => {
  const range = recent(3, Date.parse('2026-12-05T22:00:00Z'));
  expect(range).toEqual({ from: '2026-12-04', to: '2026-12-06' });
  expect(bounds(range)).toEqual({
    sinceMs: Date.parse('2026-12-03T21:00:00Z'),
    untilMs: Date.parse('2026-12-06T20:59:59.999Z'),
  });
  expect(isRange('2026-02-31', '2026-03-01')).toBe(false);
});
it('applies both dates together and rejects an inverted range', () => {
  const save = vi.fn();
  render(<DateFilter range={{ from: '2026-12-04', to: '2026-12-06' }} onChange={save} />);
  fireEvent.click(screen.getByRole('button', { name: /Dönem/ }));
  fireEvent.change(screen.getByLabelText('Bitiş'), { target: { value: '2026-12-01' } });
  expect(screen.getByRole('button', { name: 'Uygula' }).hasAttribute('disabled')).toBe(true);
  fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-11-30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Uygula' }));
  expect(save).toHaveBeenCalledWith({ from: '2026-11-30', to: '2026-12-01' });
});
