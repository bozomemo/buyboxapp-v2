/**
 * Netgsm — the SMS provider the product owner chose (2026-11-29). One adapter behind `SmsSender`
 * for both uses: sign-in verification codes (doc 18 §5.3) and band-alarm digests (doc 17 §6.1).
 *
 * Endpoints and fields are from Netgsm's own documentation (api-references §4, read 2026-11-29),
 * never from memory:
 *
 * - `POST /sms/rest/v2/send` — every message. JSON `{ msgheader, messages: [{ msg, no }],
 *   encoding, iysfilter, appname }`. `encoding: "TR"` keeps Turkish characters; `iysfilter: "0"`
 *   marks the message informational, so it is not checked against İYS — neither a code nor an
 *   alarm is a commercial message, and an İYS-filtered send would silently drop a number that
 *   never opted into marketing.
 * - `POST /sms/rest/v2/otp` — verification codes only, and only when `NETGSM_OTP=1` says the
 *   account has Netgsm's OTP package (without it every send answers `60`). Delivered within three
 *   minutes and outside the duplicate filter, but it takes no Turkish characters, so the text is
 *   folded to ASCII here.
 *
 * Authentication is HTTP Basic with the subscriber number and the password of a sub-user whose
 * type is "API Kullanıcısı". Both come from the environment; neither ever appears in a failure's
 * `detail`, which is written to the event log and shipped off the machine (doc 16).
 *
 * A refusal is a `Result`, never a throw (the port's rule). Every documented code is translated
 * into a sentence an operator can act on — `30` is a wrong password **or** a blocked IP, and the
 * message says both, because the panel setting is the one people forget after a server move.
 */
import { err, ok, type Result } from '@buybox/shared';
import type { SmsFailure, SmsSendOptions, SmsSender } from '../ports/sms.js';

export const NETGSM_BASE_URL = 'https://api.netgsm.com.tr';
export const NETGSM_SEND_PATH = '/sms/rest/v2/send';
export const NETGSM_OTP_PATH = '/sms/rest/v2/otp';
const DEFAULT_TIMEOUT_MS = 15_000;
const APP_NAME = 'BuyBox';

export interface NetgsmConfig {
  /** Subscriber number, `850xxxxxxx` form (`NETGSM_USERCODE`). */
  readonly usercode: string;
  /** Password of the "API Kullanıcısı" sub-user (`NETGSM_PASSWORD`). */
  readonly password: string;
  /** An approved sender name, 3–11 characters (`NETGSM_MSGHEADER`). */
  readonly msgheader: string;
  /** Send verification codes through the OTP endpoint (`NETGSM_OTP=1`). */
  readonly useOtpEndpoint: boolean;
  /** Injectable for tests — fixture-backed, never a live call (CLAUDE.md). */
  readonly fetchFn?: typeof fetch;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}

/**
 * What each documented code means, in the words the operator will read in the event log and on
 * the notification settings screen. `rejected` only where the number itself is the problem.
 */
const CODE_MEANINGS: Record<string, { kind: SmsFailure['kind']; text: string }> = {
  '20': { kind: 'provider_error', text: 'mesaj metni hatalı veya çok uzun' },
  '30': {
    kind: 'provider_error',
    text: 'kullanıcı adı/şifre hatalı, API alt kullanıcısının API izni yok ya da sunucunun IP adresi Netgsm panelinde izinli değil (Abonelik İşlemleri → API işlemleri)',
  },
  '40': { kind: 'provider_error', text: 'gönderici adı (NETGSM_MSGHEADER) hesapta tanımlı değil' },
  '41': { kind: 'provider_error', text: 'gönderici adı (NETGSM_MSGHEADER) hesapta tanımlı değil' },
  '50': { kind: 'rejected', text: 'numara kabul edilmedi' },
  '51': { kind: 'rejected', text: 'numara kabul edilmedi' },
  '52': { kind: 'rejected', text: 'numara kabul edilmedi' },
  '60': { kind: 'provider_error', text: 'hesapta OTP SMS paketi tanımlı değil (NETGSM_OTP=0 yapın ya da paketi alın)' },
  '70': { kind: 'provider_error', text: 'istek parametreleri hatalı' },
  '80': { kind: 'provider_error', text: 'gönderim sınırı aşıldı' },
  '85': { kind: 'provider_error', text: 'aynı numaraya bir dakikada 20\'den fazla gönderim' },
  '100': { kind: 'provider_error', text: 'Netgsm sistem hatası' },
};

/** `01`/`02` are date corrections, only possible with a scheduled send, which this never makes. */
const ACCEPTED_CODES = new Set(['00', '01', '02']);

const TURKISH_TO_ASCII: Record<string, string> = {
  ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U',
};

/** The OTP endpoint takes no Turkish characters; folding keeps the text readable rather than refused. */
export function foldTurkish(text: string): string {
  return text.replace(/[çÇğĞıİöÖşŞüÜ]/g, (ch) => TURKISH_TO_ASCII[ch] ?? ch);
}

/**
 * E.164 → Netgsm's number form: a Turkish number as its ten national digits (`5xxxxxxxxx`), any
 * other with a `00` prefix. `null` when the input is not E.164 at all.
 */
export function toNetgsmNumber(e164: string): { readonly no: string; readonly domestic: boolean } | null {
  const match = /^\+(\d{8,15})$/.exec(e164.trim());
  if (!match) return null;
  const digits = match[1]!;
  if (digits.startsWith('90') && digits.length === 12) return { no: digits.slice(2), domestic: true };
  return { no: `00${digits}`, domestic: false };
}

function describe(code: string, description: unknown): { kind: SmsFailure['kind']; detail: string } {
  const known = CODE_MEANINGS[code];
  const vendor = typeof description === 'string' && description.trim() !== '' ? ` (${description.trim()})` : '';
  return known
    ? { kind: known.kind, detail: `Netgsm ${code}: ${known.text}${vendor}` }
    : { kind: 'provider_error', detail: `Netgsm ${code}: belgelenmemiş yanıt${vendor}` };
}

interface NetgsmAnswer {
  readonly code?: unknown;
  readonly jobid?: unknown;
  readonly description?: unknown;
}

async function readAnswer(response: Response): Promise<NetgsmAnswer | null> {
  try {
    const body: unknown = await response.json();
    return body !== null && typeof body === 'object' ? (body as NetgsmAnswer) : null;
  } catch {
    return null;
  }
}

export class NetgsmSmsSender implements SmsSender {
  readonly name = 'netgsm';
  readonly available = true;

  private readonly fetchFn: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly authorization: string;

  constructor(private readonly config: NetgsmConfig) {
    this.fetchFn = config.fetchFn ?? globalThis.fetch;
    this.baseUrl = config.baseUrl ?? NETGSM_BASE_URL;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.authorization = `Basic ${Buffer.from(`${config.usercode}:${config.password}`, 'utf8').toString('base64')}`;
  }

  async send(
    to: string,
    text: string,
    options?: SmsSendOptions,
  ): Promise<Result<{ readonly providerRef: string | null }, SmsFailure>> {
    const number = toNetgsmNumber(to);
    if (number === null) return err({ kind: 'rejected', detail: 'Netgsm: numara E.164 biçiminde değil' });

    const otp = options?.purpose === 'verificationCode' && this.config.useOtpEndpoint;
    if (otp && !number.domestic) {
      return err({ kind: 'rejected', detail: 'Netgsm OTP: yurt dışı numaraya gönderilemez' });
    }
    const path = otp ? NETGSM_OTP_PATH : NETGSM_SEND_PATH;
    const body = otp
      ? { msgheader: this.config.msgheader, msg: foldTurkish(text), no: number.no }
      : {
          msgheader: this.config.msgheader,
          messages: [{ msg: text, no: number.no }],
          encoding: 'TR',
          iysfilter: '0',
          appname: APP_NAME,
        };

    let response: Response;
    try {
      response = await this.fetchFn(`${this.baseUrl}${path}`, {
        method: 'POST',
        headers: { Authorization: this.authorization, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      // The error's own message is not repeated: a fetch failure can carry the request, and the
      // request carries the Authorization header's source.
      const reason = error instanceof Error && error.name === 'TimeoutError' ? 'zaman aşımı' : 'bağlantı kurulamadı';
      return err({ kind: 'provider_error', detail: `Netgsm: ${reason}` });
    }

    // Netgsm answers refusals with a JSON code under HTTP 406 as well as 200, so the body is read
    // either way and the HTTP status only speaks when the body says nothing.
    const parsed = await readAnswer(response);
    const code = parsed && (typeof parsed.code === 'string' || typeof parsed.code === 'number') ? String(parsed.code) : null;
    if (code === null) {
      return err({ kind: 'provider_error', detail: `Netgsm: okunamayan yanıt (HTTP ${response.status})` });
    }
    if (ACCEPTED_CODES.has(code)) {
      const jobid = parsed?.jobid;
      return ok({ providerRef: typeof jobid === 'string' || typeof jobid === 'number' ? String(jobid) : null });
    }
    return err(describe(code, parsed?.description));
  }
}

/**
 * Reads the Netgsm settings from the environment. Returns the names of the missing variables —
 * names only, never a value — so `createSmsSender` can refuse to start with a sentence that says
 * which line of `.env.local` to fill in.
 */
export function netgsmConfigFromEnv(env: NodeJS.ProcessEnv): NetgsmConfig | { readonly missing: readonly string[] } {
  const read = (key: string) => (env[key] ?? '').trim();
  const usercode = read('NETGSM_USERCODE');
  const password = env.NETGSM_PASSWORD ?? '';
  const msgheader = read('NETGSM_MSGHEADER');
  const missing = [
    usercode === '' ? 'NETGSM_USERCODE' : null,
    password === '' ? 'NETGSM_PASSWORD' : null,
    msgheader === '' ? 'NETGSM_MSGHEADER' : null,
  ].filter((name): name is string => name !== null);
  if (missing.length > 0) return { missing };
  return { usercode, password, msgheader, useOtpEndpoint: read('NETGSM_OTP') === '1' };
}
