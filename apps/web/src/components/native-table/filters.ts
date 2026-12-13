export const operators = ['contains', 'notContains', 'equals', 'notEqual', 'startsWith', 'endsWith'] as const;
export const comparisons = [
  'equals',
  'notEqual',
  'lessThan',
  'greaterThan',
  'lessOrEqual',
  'greaterOrEqual',
] as const;
type Operator = (typeof operators)[number] | (typeof comparisons)[number];
type Rule = { type: Operator; filter: string };
export type Filters = Record<string, Rule>;

export function foldSearch(value: string) {
  return value.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ı/g, 'i');
}

export function textMatches(values: string[], rule: Rule) {
  const needle = foldSearch(rule.filter);
  const cells = values.map(foldSearch);
  switch (rule.type) {
    case 'contains':
      return cells.some((v) => v.includes(needle));
    case 'notContains':
      return cells.every((v) => !v.includes(needle));
    case 'equals':
      return cells.includes(needle);
    case 'notEqual':
      return !cells.includes(needle);
    case 'startsWith':
      return cells.some((v) => v.startsWith(needle));
    case 'endsWith':
      return cells.some((v) => v.endsWith(needle));
  }

  return false;
}
export function compareFilter(value: number, rule: Rule, kind: 'date' | 'number') {
  if (!Number.isFinite(value)) return false;
  const n = kind === 'date' ? Date.parse(rule.filter) : Number(rule.filter.replace(',', '.'));
  if (!Number.isFinite(n)) return false;
  const left =
    kind === 'date'
      ? Date.parse(new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(value))
      : value;
  switch (rule.type) {
    case 'equals':
      return left === n;
    case 'notEqual':
      return left !== n;
    case 'lessThan':
      return left < n;
    case 'lessOrEqual':
      return left <= n;
    case 'greaterThan':
      return left > n;
    case 'greaterOrEqual':
      return left >= n;
    default:
      return false;
  }
}
