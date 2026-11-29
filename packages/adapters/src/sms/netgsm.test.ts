/**
 * Netgsm against its documented response samples (api-references §4), never the live API.
 *
 * The fixtures are Netgsm's own sample responses from its documentation page, copied 2026-11-29;
 * they are replaced by recorded live responses once the customer's account is connected.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { foldTurkish, netgsmConfigFromEnv, NetgsmSmsSender, toNetgsmNumber, type NetgsmConfig } from './netgsm.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const CONFIG: NetgsmConfig = {
  usercode: '8501234567',
  password: 'gizli-sifre',
  msgheader: 'BASLIK',
  useOtpEndpoint: false,
};

function respond(body: string, status = 200) {
  return vi.fn(async () => new Response(body, { status, headers: { 'Content-Type': 'application/json' } }));
}

function sender(fetchFn: typeof fetch, overrides: Partial<NetgsmConfig> = {}) {
  return new NetgsmSmsSender({ ...CONFIG, ...overrides, fetchFn });
}

function requestOf(fetchFn: ReturnType<typeof vi.fn>): { url: string; init: RequestInit; body: Record<string, unknown> } {
  const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
  return { url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> };
}

describe('NetgsmSmsSender — the request', () => {
  it('posts a notification to /sms/rest/v2/send with Turkish encoding, informational İYS flag and Basic auth', async () => {
    const fetchFn = respond(fixture('netgsm-send-success.json'));
    await sender(fetchFn).send('+905321234567', '3 yeni fiyat ihlali — Alarmlar ekranına bakın', { purpose: 'notification' });
    const { url, init, body } = requestOf(fetchFn);
    expect(url).toBe('https://api.netgsm.com.tr/sms/rest/v2/send');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('8501234567:gizli-sifre').toString('base64')}`,
    );
    expect(body).toEqual({
      msgheader: 'BASLIK',
      messages: [{ msg: '3 yeni fiyat ihlali — Alarmlar ekranına bakın', no: '5321234567' }],
      encoding: 'TR',
      iysfilter: '0',
      appname: 'BuyBox',
    });
  });

  it.each([
    { name: 'a code without the OTP package goes through /send, Turkish intact', useOtpEndpoint: false, path: '/sms/rest/v2/send' },
    { name: 'a code with the OTP package goes through /otp', useOtpEndpoint: true, path: '/sms/rest/v2/otp' },
  ])('$name', async ({ useOtpEndpoint, path }) => {
    const fetchFn = respond(fixture(useOtpEndpoint ? 'netgsm-otp-success.json' : 'netgsm-send-success.json'));
    await sender(fetchFn, { useOtpEndpoint }).send('+905321234567', 'Doğrulama kodunuz: 123456', { purpose: 'verificationCode' });
    const { url, body } = requestOf(fetchFn);
    expect(url).toBe(`https://api.netgsm.com.tr${path}`);
    if (useOtpEndpoint) expect(body).toEqual({ msgheader: 'BASLIK', msg: 'Dogrulama kodunuz: 123456', no: '5321234567' });
    else expect(body).toMatchObject({ messages: [{ msg: 'Doğrulama kodunuz: 123456', no: '5321234567' }], encoding: 'TR' });
  });

  it('a notification never uses the OTP endpoint, even with the package', async () => {
    const fetchFn = respond(fixture('netgsm-send-success.json'));
    await sender(fetchFn, { useOtpEndpoint: true }).send('+905321234567', 'x', { purpose: 'notification' });
    expect(requestOf(fetchFn).url).toBe('https://api.netgsm.com.tr/sms/rest/v2/send');
  });
});

describe('NetgsmSmsSender — the answer', () => {
  it('a queued send returns the jobid as the provider reference', async () => {
    const result = await sender(respond(fixture('netgsm-send-success.json'))).send('+905321234567', 'x');
    expect(result).toEqual({ ok: true, value: { providerRef: '17377215342605050417149344' } });
  });

  it.each([
    { code: '20', kind: 'provider_error', phrase: 'mesaj metni' },
    { code: '30', kind: 'provider_error', phrase: 'IP adresi' },
    { code: '40', kind: 'provider_error', phrase: 'NETGSM_MSGHEADER' },
    { code: '50', kind: 'rejected', phrase: 'numara' },
    { code: '60', kind: 'provider_error', phrase: 'OTP SMS paketi' },
    { code: '70', kind: 'provider_error', phrase: 'parametre' },
    { code: '80', kind: 'provider_error', phrase: 'sınırı' },
    { code: '85', kind: 'provider_error', phrase: 'bir dakikada' },
    { code: '100', kind: 'provider_error', phrase: 'sistem hatası' },
    { code: '99', kind: 'provider_error', phrase: 'belgelenmemiş' },
  ])('code $code → $kind, explained', async ({ code, kind, phrase }) => {
    const body = JSON.stringify({ code, jobid: null, description: 'error message desc.' });
    const result = await sender(respond(body, 406)).send('+905321234567', 'x');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe(kind);
      expect(result.error.detail).toContain(`Netgsm ${code}`);
      expect(result.error.detail).toContain(phrase);
    }
  });

  it('the recorded code-30 sample never leaks the password or the auth header', async () => {
    const result = await sender(respond(fixture('netgsm-send-error-30.json'), 406)).send('+905321234567', 'x');
    expect(JSON.stringify(result)).not.toContain('gizli-sifre');
    expect(JSON.stringify(result)).not.toContain(Buffer.from('8501234567:gizli-sifre').toString('base64'));
  });

  it.each([
    { name: 'a body that is not JSON', fetchFn: respond('<html>bad gateway</html>', 502), phrase: 'HTTP 502' },
    { name: 'a network failure', fetchFn: vi.fn(async () => Promise.reject(new TypeError('fetch failed: secret'))), phrase: 'bağlantı' },
  ])('$name is a provider error, without the raw error text', async ({ fetchFn, phrase }) => {
    const result = await sender(fetchFn as unknown as typeof fetch).send('+905321234567', 'x');
    expect(result).toEqual({ ok: false, error: { kind: 'provider_error', detail: expect.stringContaining(phrase) } });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it.each([
    { name: 'not E.164', to: '05321234567', otp: false },
    { name: 'abroad through OTP', to: '+421901234567', otp: true },
  ])('refuses without calling Netgsm: $name', async ({ to, otp }) => {
    const fetchFn = respond(fixture('netgsm-send-success.json'));
    const result = await sender(fetchFn, { useOtpEndpoint: otp }).send(to, 'x', { purpose: 'verificationCode' });
    expect(result.ok).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('helpers', () => {
  it.each([
    { e164: '+905321234567', expected: { no: '5321234567', domestic: true } },
    { e164: '+421901234567', expected: { no: '00421901234567', domestic: false } },
    { e164: '5321234567', expected: null },
  ])('toNetgsmNumber($e164)', ({ e164, expected }) => {
    expect(toNetgsmNumber(e164)).toEqual(expected);
  });

  it('folds every Turkish letter for the OTP endpoint', () => {
    expect(foldTurkish('çÇğĞıİöÖşŞüÜ doğrulama')).toBe('cCgGiIoOsSuU dogrulama');
  });

  it.each([
    { name: 'all set', env: { NETGSM_USERCODE: ' 850 ', NETGSM_PASSWORD: 'p', NETGSM_MSGHEADER: 'B', NETGSM_OTP: '1' }, expected: { usercode: '850', password: 'p', msgheader: 'B', useOtpEndpoint: true } },
    { name: 'OTP off by default', env: { NETGSM_USERCODE: '850', NETGSM_PASSWORD: 'p', NETGSM_MSGHEADER: 'B' }, expected: { usercode: '850', password: 'p', msgheader: 'B', useOtpEndpoint: false } },
    { name: 'names what is missing, never a value', env: { NETGSM_PASSWORD: 'p' }, expected: { missing: ['NETGSM_USERCODE', 'NETGSM_MSGHEADER'] } },
  ])('netgsmConfigFromEnv: $name', ({ env, expected }) => {
    expect(netgsmConfigFromEnv(env)).toEqual(expected);
  });
});
