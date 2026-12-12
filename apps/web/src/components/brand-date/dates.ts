export type DateRange = { from: string; to: string };
const day = 86400000;
export function turkeyDate(ms: number) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms);
}
export function recent(days = 30, now = Date.now()): DateRange {
  return { from: turkeyDate(now - (days - 1) * day), to: turkeyDate(now) };
}
function valid(s: string | undefined) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const n = Date.parse(s + 'T00:00:00Z');
  return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === s;
}
export function isRange(from?: string, to?: string) {
  return valid(from) && valid(to) && from! <= to!;
}
export function bounds(range: DateRange) {
  return {
    sinceMs: Date.parse(range.from + 'T00:00:00+03:00'),
    untilMs: Date.parse(range.to + 'T23:59:59.999+03:00'),
  };
}

export function recentMonth(now = Date.now()): DateRange {
  const monthEnd = new Date(recent(1, now).to + 'T00:00:00Z');
  const start = new Date(monthEnd);
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() - 1);
  const previousLast = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  start.setUTCDate(Math.min(monthEnd.getUTCDate(), previousLast) + 1);
  return { from: start.toISOString().slice(0, 10), to: turkeyDate(now) };
}
