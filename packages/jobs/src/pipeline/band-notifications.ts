/**
 * The band-violation message (doc 17 §6, build plan 11.7). Pure, and exported so the wording is
 * testable without a network — this is where the product speaks to someone who is not looking at
 * the screen's caveats.
 *
 * Only **openings** are told; continuations and resolutions are not (doc 17 §6): a resolution
 * fires on every threshold edit and teaches people to ignore the channel.
 */
import type { NotificationMessage } from '@buybox/adapters';
import type { bandViolationsRepo } from '@buybox/db';
import { MAX_VIOLATIONS_PER_MESSAGE } from '../notify-config.js';

const KIND_TEXT = { belowMin: 'min altında', aboveMax: 'max üstünde' } as const;

/** Kuruş → `1.234,56 ₺`, in `bigint` throughout: money never routes through a float. */
export function formatLira(kurus: bigint): string {
  const negative = kurus < 0n;
  const abs = negative ? -kurus : kurus;
  const lira = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative ? '-' : ''}${lira},${String(abs % 100n).padStart(2, '0')} ₺`;
}

/** Europe/Istanbul has been UTC+3 all year since 2016 — no DST to follow. */
const ISTANBUL_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Epoch ms → `HH:MM` in Istanbul. */
export function istanbulClock(epochMs: number): string {
  const d = new Date(epochMs + ISTANBUL_OFFSET_MS);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

export function formatBandViolationMessage(
  violations: readonly bandViolationsRepo.BandViolationListRow[],
): NotificationMessage {
  const total = violations.length;
  // An opening can wait for configuration while the underlying alarm closes.
  // Keep the outbox intact, but give actionable alarms the limited space first.
  const open = violations.filter((v) => v.state === 'open');
  const resolved = violations.filter((v) => v.state === 'resolved');
  const shown = [...open, ...resolved].slice(0, MAX_VIOLATIONS_PER_MESSAGE);
  const omitted = total - shown.length;
  const headline = resolved.length
    ? `Fiyat alarmları — ${open.length} açık, ${resolved.length} kapandı`
    : `${total} yeni fiyat ihlali`;

  const lines = resolved.length
    ? [headline, 'Her fiyat, ihlalin en son görüldüğü taramaya aittir.', '']
    : [`${headline} — buybox'taki satıcı bandın dışında`, ''];
  for (const v of shown) {
    // Brand roadmap §6.7: a breach the coupon alone made is a different talk with the dealer.
    const coupon =
      v.basis === 'coupon' ? ' (yalnız kuponla; raf fiyatı bantta)' : v.priceSource === 'finalPrice' ? ' (kuponlu)' : '';
    const pack = v.unitMultiplier === 1 ? '' : ` ×${v.unitMultiplier}`;
    const state = resolved.length ? (v.state === 'open' ? '[Açık] ' : '[Kapandı] ') : '';
    lines.push(
      `• ${state}${v.brandProductName} — ${v.cardLabel}${pack} (${v.marketplaceCode}): ${KIND_TEXT[v.kind]}, ` +
        `${v.sellerName || 'satıcı adı yok'} ${formatLira(v.observedPrice)}${coupon}, sınır ${formatLira(v.thresholdApplied)}`,
    );
  }
  if (omitted > 0) lines.push(`• …ve ${omitted} ihlal daha.`);
  lines.push('');
  lines.push('Fiyatlar pazaryerinin herkese açık ürün sayfasından okunmuştur. Ayrıntı: Marka Denetimi → Alarmlar.');

  return {
    subject: headline,
    text: lines.join('\n'),
    // The time of the newest opening, so two digests are never the same text: Netgsm's normal
    // route drops a text identical to one sent to the same number within the hour
    // (api-references §4), and "3 yeni fiyat ihlali" recurs.
    shortText:
      total === 0
        ? `${headline} — Alarmlar ekranına bakın`
        : `${headline} (${istanbulClock(Math.max(...violations.map((v) => v.firstSeenAt)))}) — Alarmlar ekranına bakın`,
    items: shown.map((v) => ({
      id: v.id,
      brandProduct: v.brandProductName,
      card: v.cardLabel,
      marketplace: v.marketplaceCode,
      kind: v.kind,
      seller: v.sellerName,
      sellerRef: v.sellerRef,
      // Kuruş as a decimal string, as money crosses every wire in this system.
      price: v.observedPrice.toString(),
      priceSource: v.priceSource,
      basis: v.basis,
      threshold: v.thresholdApplied.toString(),
      unitMultiplier: v.unitMultiplier,
      firstSeenAt: v.firstSeenAt,
      ...(resolved.length ? { state: v.state, resolvedAt: v.resolvedAt } : {}),
    })),
    omitted,
  };
}
