import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Field, PageHeader, Section, TextInput } from '../ui';
import { Help } from './index';

afterEach(cleanup);

it('keeps the title, section and form control accessible by their original names', () => {
  render(
    <>
      <PageHeader title="Stok" help="Ürün listeniz." />
      <Section id="prices" title="Fiyatlar" help="Tutarlar TL cinsindendir.">
        <Field label="PSF" help="Birim satış fiyatı">
          <TextInput />
        </Field>
      </Section>
    </>,
  );
  expect(screen.getByRole('heading', { name: 'Stok' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Fiyatlar' })).toBeTruthy();
  expect(screen.getByLabelText('PSF').tagName).toBe('INPUT');
  expect(screen.getByRole('button', { name: 'PSF hakkında bilgi' }).closest('label')).toBeNull();
});

it('opens without submitting or triggering a parent action, closes on Escape and outside presses', () => {
  const action = vi.fn();
  render(
    <form onSubmit={action} onClick={action}>
      <Help label="Makas" text="Fiyat aralığı" />
    </form>,
  );
  const btn = screen.getByRole('button');
  fireEvent.click(btn);
  expect(action).not.toHaveBeenCalled();
  expect(screen.getByRole('tooltip').id).toBe(btn.getAttribute('aria-describedby'));
  fireEvent.keyDown(btn, { key: 'Escape' });
  expect(screen.queryByRole('tooltip')).toBeNull();
  fireEvent.click(btn);
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole('tooltip')).toBeNull();
  expect(btn.getAttribute('aria-expanded')).toBe('false');
});

it('renders no button for a field that needs no explanation', () => {
  render(<Help label="Ürün adı" />);
  expect(screen.queryByRole('button')).toBeNull();
});
