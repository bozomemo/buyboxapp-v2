import type { ReactNode } from 'react';
export type Id = string;
export type Kind = 'number' | 'date' | 'text' | 'none';
export type Sort = { id: Id; direction: 'asc' | 'desc' };
export type Pin = 'left' | 'right' | null;
export type Column = {
  id: Id;
  label: string;
  width: number;
  sized?: boolean;
  visible: boolean;
  pin: Pin;
  kind?: Kind;
  header?: ReactNode;
  help?: ReactNode;
  hint?: string;
  sortable?: boolean;
  exportable?: boolean;
};
export const clamp = (_id: string, width: number) => Math.max(66, Math.min(580, Math.round(width)));
export function restore(raw: string | null, original: Column[]): Column[] {
  try {
    let parsed: unknown = JSON.parse(raw ?? '[]');
    // Migrate saved column states from both previous table implementations.
    if (parsed && typeof parsed === 'object' && 'order' in parsed && Array.isArray(parsed.order)) {
      const prefs = parsed as { order: string[]; hidden?: string[]; widths?: Record<string, number> };
      parsed = prefs.order.map((id) => ({
        id,
        visible: !prefs.hidden?.includes(id),
        width: prefs.widths?.[id],
      }));
    }
    if (!Array.isArray(parsed)) return original;
    const map = new Map(original.map((c) => [c.id, c]));
    const saved: Column[] = [];
    for (const item of parsed) {
      const column = map.get(item?.id ?? item?.colId);
      if (!column) continue;
      map.delete(column.id);
      saved.push({
        ...column,
        sized: item.sized === true,
        visible:
          typeof item.hide === 'boolean'
            ? !item.hide
            : typeof item.visible === 'boolean'
              ? item.visible
              : column.visible,
        pin: item.pin === 'left' || item.pin === 'right' ? item.pin : null,
        width: Number.isFinite(item.width) ? clamp(column.id, item.width) : column.width,
      });
    }
    const result = [...saved, ...map.values()];
    return result.some((c) => c.visible) ? result : original;
  } catch {
    return original;
  }
}
export function move(columns: Column[], source: Id, target: Id) {
  const from = columns.findIndex((c) => c.id === source),
    to = columns.findIndex((c) => c.id === target);
  if (from === to || from < 0 || to < 0) return columns;
  const result = [...columns],
    entry = columns[from]!;
  result.splice(from, 1);
  result.splice(to, 0, { ...entry, pin: columns[to]!.pin });
  return result;
}
export function ordered(columns: Column[]) {
  const rank = (c: Column) => (c.pin === 'left' ? -1 : c.pin === 'right' ? 1 : 0);
  return [...columns].sort((a, b) => rank(a) - rank(b));
}

export function layout(columns: Column[], available: number, selectWidth = 40) {
  const shown = ordered(columns.filter((c) => c.visible));
  const stretch =
    shown.find((c) => c.id === 'name' && !c.sized) ??
    shown.find((c) => !c.pin && !c.sized && c.id === 'category') ??
    shown.find((c) => !c.pin && !c.sized) ??
    shown[0];
  const extra = Math.max(0, available - selectWidth - shown.reduce((sum, c) => sum + c.width, 0));
  const cells = shown.map((c) => ({ ...c, width: c === stretch ? c.width + extra : c.width }));
  // Keep part of the scrolling area reachable even when a saved layout is wider than the phone.
  const pinSpace = cells.reduce((n, c) => n + (c.pin ? c.width : 0), 0);
  const fit = pinSpace + selectWidth + 120 <= available;
  let left = selectWidth,
    right = cells.reduce((n, c) => (c.pin === 'right' ? n + c.width : n), 0);
  return cells.map((c) => {
    const pin = fit ? c.pin : null;
    if (pin === 'right') right -= c.width;
    const offset = pin === 'right' ? right : left;
    if (pin === 'left') left += c.width;
    return { ...c, pin, offset };
  });
}
