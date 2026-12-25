import { z } from 'zod';
import { readEnabledModules } from './modules.js';
import { sql } from 'drizzle-orm';
import { configRepo, type AppDatabase } from '@buybox/db';
import { smtpSettingsFromEnv, createSmtpTransport } from '@buybox/adapters';
import { isSystemPaused } from './scheduler.js';
import { workbook } from './report-excel.js';
export const reportKey = 'brand.buybox.report';
export const reportMail = reportKey + '.mail';
// Only a single, explicitly saved report address enables the separate schedule.
export function reportRecipient(value: unknown) {
  const parsed = z.string().trim().email().safeParse(value);
  return parsed.success ? parsed.data : null;
}
const day = 86400000;
export function localDay(time: number) {
  return new Date(time + 10800000).toISOString().slice(0, 10);
}
export type Card = {
  id: string;
  market: string;
  name: string;
  barcode: string | null;
  psf: number | null;
  ref: string;
};
export type Look = {
  id: string;
  at: number;
  seller: string | null;
  name: string | null;
  identity: string | null;
  price: number | null;
};
export function summarize(card: Card, looks: Look[], date: string, now: number) {
  const start = Date.parse(date + 'T00:00:00+03:00'),
    end = Math.min(start + day, now);
  const moves: (Look & { duration: number })[] = [];
  for (const l of looks) {
    if (l.at >= end) break;
    const prev = moves.at(-1);
    if (prev && prev.seller === l.seller && prev.price === l.price) continue;
    if (l.at <= start) moves.length = 0;
    moves.push({ ...l, at: Math.max(start, l.at), duration: 0 });
  }
  const totals = new Map<
    string,
    { name: string; identity: string | null; duration: number; prices: Map<number, number> }
  >();
  let min: number | null = null;
  moves.forEach((m, i) => {
    m.duration = (moves[i + 1]?.at ?? end) - m.at;
    if (!m.seller || !m.price) return;
    min = min === null ? m.price : Math.min(min, m.price);
    const t = totals.get(m.seller) ?? {
      name: m.name || m.seller,
      identity: m.identity,
      duration: 0,
      prices: new Map<number, number>(),
    };
    t.duration += m.duration;
    t.prices.set(m.price, (t.prices.get(m.price) ?? 0) + m.duration);
    totals.set(m.seller, t);
  });
  const sellers = Array.from(totals.values(), (t) => {
    const [price, duration] = [...t.prices].sort((a, b) => b[1] - a[1])[0]!;
    return { name: t.name, identity: t.identity, share: t.duration / day, price, priceShare: duration / day };
  }).sort((a, b) => b.share - a.share);
  return {
    card,
    date,
    moves,
    sellers,
    min,
    unknown: Math.max(0, 1 - sellers.reduce((s, v) => s + v.share, 0)),
  };
}
export type Daily = ReturnType<typeof summarize>;
export async function selectedCards(db: AppDatabase): Promise<string[]> {
  const ids: unknown = JSON.parse((await configRepo.getAppSetting(db, reportKey))?.value ?? '[]');
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
}
export async function dailyReports(
  db: AppDatabase,
  ids: string[],
  from: string,
  to: string,
  now = Date.now(),
) {
  if (db.dialect !== 'postgres') throw Error('PostgreSQL gerekli');
  if (!ids.length) return [];
  const list = sql.join(
    ids.map((id) => sql`${id}`),
    sql`,`,
  );
  const start = Date.parse(from + 'T00:00:00+03:00'),
    end = Date.parse(to + 'T00:00:00+03:00') + day;
  const cards = (
    await db.db.execute<Card>(
      sql`SELECT p.id,p.marketplace_code market,p.product_ref ref,coalesce(b.name,p.label) name,coalesce(b.barcode,p.barcode) barcode,(b.reference_price*c.unit_multiplier)::float8/100 psf FROM tracked_products p LEFT JOIN brand_product_cards c ON c.tracked_product_id=p.id LEFT JOIN brand_products b ON b.id=c.brand_product_id WHERE p.id IN (${list}) ORDER BY name,market,p.id`,
    )
  ).rows;
  const looks = (
    await db.db.execute<Look>(sql`WITH history AS (
 SELECT o.* FROM tracked_product_observations o WHERE o.tracked_product_id IN (${list}) AND o.observed_at>=${start} AND o.observed_at<${end} AND (o.status='noOffers' OR (o.status='ok' AND o.rank=1))
 UNION ALL SELECT last.* FROM tracked_products t CROSS JOIN LATERAL (SELECT * FROM tracked_product_observations WHERE tracked_product_id=t.id AND observed_at<${start} AND (status='noOffers' OR (status='ok' AND rank=1)) ORDER BY observed_at DESC LIMIT 1) last WHERE t.id IN (${list}))
 SELECT p.id,o.observed_at::float8 AS "at",case when o.status='ok' then o.seller_ref end seller,o.seller_name name,i.official_name identity,case when o.status='ok' then (CASE WHEN EXISTS(SELECT 1 FROM brand_product_cards bc WHERE bc.tracked_product_id=p.id) THEN coalesce(o.final_price,o.price) ELSE o.price END)::float8/100 end price
 FROM history o JOIN tracked_products p ON p.id=o.tracked_product_id LEFT JOIN competitor_sellers s ON s.marketplace_code=p.marketplace_code AND s.seller_ref=o.seller_ref LEFT JOIN competitor_seller_identities i ON i.competitor_seller_id=s.id ORDER BY o.observed_at`)
  ).rows;
  const result: Daily[] = [];
  for (const card of cards) {
    const history = looks.filter((x) => x.id === card.id);
    for (let t = start; t < end; t += day) result.push(summarize(card, history, localDay(t), now));
  }
  return result;
}
export { workbook };
export async function sendDailyReport(
  db: AppDatabase,
  now = Date.now(),
  transport = createSmtpTransport,
  env = process.env,
) {
  if (db.dialect !== 'postgres' || new Date(now + 10800000).getUTCHours() !== 8) return;
  const setting = await configRepo.getAppSetting(db, reportMail);
  const recipient = reportRecipient(setting?.value);
  if (
    !setting ||
    !recipient ||
    setting.updatedAt >= Date.parse(localDay(now) + 'T08:00:00+03:00') ||
    !(await readEnabledModules(db)).brand ||
    (await isSystemPaused(db))
  )
    return;
  const smtp = smtpSettingsFromEnv(env);
  if (!smtp) return;
  const date = localDay(now - day),
    key = reportMail + '.' + date;
  if (await configRepo.getAppSetting(db, key)) return;
  const data = await dailyReports(db, await selectedCards(db), date, date, now);
  if (!data.length) return;
  const content = await workbook(data);
  const current = await configRepo.getAppSetting(db, reportMail);
  if (
    current?.updatedAt !== setting.updatedAt ||
    current.value !== setting.value ||
    (await isSystemPaused(db))
  )
    return;
  const claim = await db.db.execute(
    sql`INSERT INTO app_settings(key,value,updated_by,updated_at) VALUES (${key},'sending','buybox-report',${now}) ON CONFLICT DO NOTHING RETURNING key`,
  );
  if (!claim.rows.length) return;
  const mail = {
    from: smtp.from,
    to: [recipient],
    subject: 'Buybox raporu · ' + date,
    text: 'Günlük Buybox raporunuz ektedir.',
    attachments: [{ filename: 'Buybox-' + date + '.xlsx', content }],
  };
  try {
    await (await transport(smtp)).sendMail(mail);
  } catch {
    await db.db.execute(sql`UPDATE app_settings SET value='failed' WHERE key=${key}`);
    throw Error('Rapor gönderilemedi');
  }
  await db.db.execute(sql`UPDATE app_settings SET value='sent' WHERE key=${key}`);
}
