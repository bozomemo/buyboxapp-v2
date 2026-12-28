export const basisNames = {
  hepsiburada: 'Hepsiburada',
  trendyol: 'Trendyol',
  min: 'En düşük değer',
  max: 'En yüksek değer',
} as const;
export type Basis = keyof typeof basisNames;
export type LaneSort<Id extends string = string> = { id: Id; direction: 'asc' | 'desc'; basis?: Basis };

type Value = string | number;
const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
export function compareValues(a: Value, b: Value) {
  return typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b));
}

// Resolve the value and its visible source together. Direction orders whole rows only.
export function pickLane<T>(
  lanes: readonly T[],
  basis: Basis,
  marketOf: (lane: T) => string,
  valueOf: (lane: T) => Value | null,
  primary?: (lane: T) => boolean,
) {
  let chosen: { lane: T; value: Value } | undefined;
  const market = basis === 'hepsiburada' || basis === 'trendyol' ? basis : null;
  for (const lane of lanes) {
    if (market && marketOf(lane) !== market) continue;
    const value = valueOf(lane);
    if (value == null || value === '' || (typeof value === 'number' && !Number.isFinite(value))) continue;
    if (!chosen) {
      chosen = { lane, value };
    } else if (market) {
      if (primary?.(lane) && !primary(chosen.lane)) chosen = { lane, value };
    } else {
      const cmp = compareValues(value, chosen.value);
      if (basis === 'max' ? cmp > 0 : cmp < 0) chosen = { lane, value };
    }
  }
  return chosen;
}
