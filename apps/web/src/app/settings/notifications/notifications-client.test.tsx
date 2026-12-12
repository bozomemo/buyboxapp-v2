import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubFetch } from '@/test-utils';
import { NotificationsClient } from './notifications-client';

/** Smoke test for `/settings/notifications` (doc 15 §6): one `fetch` stub, one stable phrase per case. */

afterEach(() => cleanup());

const DATA = {
  channels: [
    { code: 'webhook', ready: true, reason: null },
    { code: 'email', ready: false, reason: 'e-posta sunucusu ayarlanmamış' },
    { code: 'sms', ready: false, reason: 'SMS sağlayıcısı seçilmemiş' },
  ],
  recipients: { email: ['a@x.com'], sms: [] },
  counts: [{ channel: 'email', state: 'pending', n: 3 }],
};

describe('NotificationsClient', () => {
  it('loading', async () => {
    stubFetch({ '/api/settings/notifications': { pending: true } });
    render(<NotificationsClient />);
    expect(await screen.findByText('Bildirim ayarları yükleniyor…')).toBeTruthy();
  });

  it('error', async () => {
    stubFetch({ '/api/settings/notifications': { reject: new Error('network down') } });
    render(<NotificationsClient />);
    expect(await screen.findByText('network down')).toBeTruthy();
  });

  it('locks only the edited channel and sends the saved snapshot for comparison', async () => {
    stubFetch({
      '/api/settings/notifications': {
        body: { ...DATA, channels: [{ code: 'email', ready: true }, { code: 'sms', ready: true }],
          recipients: { email: ['a@x.com'], sms: ['+905321234567'] } },
      },
      '/api/settings/notifications/test': { body: { ok: true } },
    });
    render(<NotificationsClient />);
    const field = await screen.findByDisplayValue('a@x.com');
    expect(screen.getByRole('note').textContent).toContain('eski alarmları');
    const email = screen.getByRole<HTMLButtonElement>('button', { name: 'E-posta test mesajı gönder' });
    const sms = screen.getByRole<HTMLButtonElement>('button', { name: 'SMS test mesajı gönder' });
    fireEvent.change(field, { target: { value: 'b@x.com' } });
    expect(email.disabled).toBe(true);
    expect(sms.disabled).toBe(false);
    fireEvent.click(email);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    fireEvent.change(field, { target: { value: '  a@x.com; ' } });
    expect(email.disabled).toBe(false);
    fireEvent.click(email);
    expect(await screen.findByText('E-posta test mesajı gönderildi.')).toBeTruthy();
    expect(vi.mocked(fetch)).toHaveBeenLastCalledWith('/api/settings/notifications/test', expect.objectContaining({
      body: JSON.stringify({ channel: 'email', expectedRecipients: ['a@x.com'] }),
    }));
  });

  it('reports an indeterminate test outcome without retrying or clearing the form', async () => {
    stubFetch({
      '/api/settings/notifications': { body: DATA },
      '/api/settings/notifications/test': { reject: new Error('offline') },
    });
    render(<NotificationsClient />);
    fireEvent.click(await screen.findByRole('button', { name: 'Webhook test mesajı gönder' }));
    expect(await screen.findByText(/Gönderim sonucu alınamadı/)).toBeTruthy();
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    expect(screen.getByDisplayValue('a@x.com')).toBeTruthy();
  });

  it('shows each channel state, why an unready one waits, and its pending count', async () => {
    stubFetch({ '/api/settings/notifications': { body: DATA } });
    render(<NotificationsClient />);
    expect(await screen.findByText(/· hazır/)).toBeTruthy();
    expect(screen.getByText(/e-posta sunucusu ayarlanmamış/)).toBeTruthy();
    expect(screen.getByText('3 bekliyor')).toBeTruthy();
    expect(screen.getByDisplayValue('a@x.com')).toBeTruthy();
  });
});
