import type { bandViolationsRepo } from '@buybox/db';
import { describe, expect, it } from 'vitest';
import { parseNotificationRecipients } from '../notify-config.js';
import { formatBandViolationMessage, formatLira, istanbulClock } from './band-notifications.js';

function violation(i: number, overrides: Partial<bandViolationsRepo.BandViolationListRow> = {}) {
  return {
    id: `v${i}`,
    brandProductId: 'bp',
    trackedProductId: 'tp',
    kind: 'belowMin',
    sellerRef: '9',
    sellerName: 'Ucuzcu',
    state: 'open',
    firstSeenAt: 0,
    lastSeenAt: 0,
    resolvedAt: null,
    resolution: null,
    thresholdApplied: 160_00n,
    unitMultiplier: 1,
    observedPrice: 150_00n,
    priceSource: 'price',
    basis: 'shelf',
    snapshot: '[]',
    brandProductName: 'Ton 85g',
    cardLabel: 'Kart',
    cardUrl: '/x',
    marketplaceCode: 'trendyol',
    ...overrides,
  } as bandViolationsRepo.BandViolationListRow;
}

describe('formatLira', () => {
  it.each([
    [0n, '0,00 ₺'],
    [5n, '0,05 ₺'],
    [150_00n, '150,00 ₺'],
    [1_234_567_89n, '1.234.567,89 ₺'],
  ])('%s → %s', (kurus, text) => {
    expect(formatLira(kurus)).toBe(text);
  });
});

describe('istanbulClock', () => {
  it.each([
    { at: Date.UTC(2026, 10, 29, 11, 5), expected: '14:05' },
    { at: Date.UTC(2026, 10, 29, 21, 30), expected: '00:30' },
  ])('$expected', ({ at, expected }) => {
    expect(istanbulClock(at)).toBe(expected);
  });
});

describe('formatBandViolationMessage', () => {
  it('names product, card, kind, seller, price and bound; marks a coupon price and a pack', () => {
    const message = formatBandViolationMessage([
      violation(1, { priceSource: 'finalPrice', unitMultiplier: 3, kind: 'aboveMax' }),
    ]);
    expect(message.subject).toBe('1 yeni fiyat ihlali');
    // firstSeenAt 0 is 03:00 in Istanbul — the newest opening's time keeps repeated digests distinct.
    expect(message.shortText).toBe('1 yeni fiyat ihlali (03:00) — Alarmlar ekranına bakın');
    expect(message.text).toContain('• Ton 85g — Kart ×3 (trendyol): max üstünde, Ucuzcu 150,00 ₺ (kuponlu), sınır 160,00 ₺');
    expect(message.items).toEqual([expect.objectContaining({ id: 'v1', price: '15000', threshold: '16000' })]);
    expect(message.omitted).toBe(0);
  });

  /** Brand roadmap §6.7: a breach the coupon alone made is told as such. */
  it('says when only the coupon price is outside the band', () => {
    const message = formatBandViolationMessage([violation(1, { priceSource: 'finalPrice', basis: 'coupon' })]);
    expect(message.text).toContain('Ucuzcu 150,00 ₺ (yalnız kuponla; raf fiyatı bantta), sınır 160,00 ₺');
    expect(message.items).toEqual([expect.objectContaining({ basis: 'coupon' })]);
  });

  it('keeps actionable alarms visible even if a backlog of closed alarms exceeds the message cap', () => {
    const closed = Array.from({ length: 12 }, (_, i) => violation(i, { state: 'resolved', resolvedAt: 50 }));
    const message = formatBandViolationMessage([...closed, violation(50)]);
    expect(message.subject).toBe('Fiyat alarmları — 1 açık, 12 kapandı');
    expect(message.shortText).toContain('1 açık, 12 kapandı (03:00)');
    expect(message.text).toContain('[Açık]');
    expect(message.text).toContain('[Kapandı]');
    expect(message.items[0]).toMatchObject({ id: 'v50', state: 'open' });
    expect(message.items[1]).toMatchObject({ id: 'v0', state: 'resolved', resolvedAt: 50 });
    expect(message.omitted).toBe(3);
  });

  it('never describes an already closed alarm as current', () => {
    const message = formatBandViolationMessage([violation(1, { state: 'resolved', resolvedAt: 1 })]);
    expect(message.text).toContain('0 açık, 1 kapandı');
    expect(message.text).not.toContain('bandın dışında');
    expect(message.shortText).not.toContain('yeni');
  });

  it('caps the list at 10 and counts the rest', () => {
    const message = formatBandViolationMessage(Array.from({ length: 13 }, (_, i) => violation(i)));
    expect(message.subject).toBe('13 yeni fiyat ihlali');
    expect(message.items).toHaveLength(10);
    expect(message.omitted).toBe(3);
    expect(message.text).toContain('…ve 3 ihlal daha.');
  });
});

describe('parseNotificationRecipients', () => {
  it.each([
    { name: 'empty', input: {}, expected: { email: [], sms: [] } },
    {
      name: 'trims, lower-cases and de-duplicates e-mail',
      input: { email: [' Ali@X.com ', 'ali@x.com', ''] },
      expected: { email: ['ali@x.com'], sms: [] },
    },
    {
      name: 'Turkish mobile typed locally becomes E.164',
      input: { sms: ['0532 123 45 67', '5321234567', '+905321234567'] },
      expected: { email: [], sms: ['+905321234567'] },
    },
  ])('$name', ({ input, expected }) => {
    expect(parseNotificationRecipients(input)).toEqual(expected);
  });

  it('reports every bad entry', () => {
    expect(parseNotificationRecipients({ email: ['nope'], sms: ['12'] })).toEqual({
      errors: ['Geçersiz e-posta adresi: nope', 'Geçersiz telefon numarası: +9012'],
    });
  });
});
