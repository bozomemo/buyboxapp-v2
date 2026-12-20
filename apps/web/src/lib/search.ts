/** For display searches only. Keep identifiers, saved values and identity checks unchanged. */
export function foldSearch(value: string): string {
  return value.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ı/g, 'i');
}
