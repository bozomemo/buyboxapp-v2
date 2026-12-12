type CompanyIdentity = {
  key: string;
  officialName?: string | null;
  storedTax?: string | null;
  resolvedTax?: string | null;
};
export function companyKeys(records: CompanyIdentity[]) {
  const numbersByTitle = new Map<string, Set<string>>();
  const rows = records.map((record) => {
    const title =
      record.officialName?.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleUpperCase('tr-TR') || '';
    const stored = record.storedTax?.trim(),
      resolved = record.resolvedTax?.trim();
    const raw = stored || resolved || '';
    const vkn = /^\d{10}$/.test(raw) ? raw : '';
    const conflict = !!(stored && resolved && stored !== resolved);
    if (title) {
      const numbers = numbersByTitle.get(title) ?? new Set<string>();
      for (const n of [stored, resolved]) if (n) numbers.add(n);
      numbersByTitle.set(title, numbers);
    }
    return { key: record.key, title, vkn, conflict, raw };
  });
  const keys = new Map<string, string>();
  for (const row of rows) {
    if (row.conflict || (row.raw && !row.vkn)) continue;
    if (row.vkn) {
      keys.set(row.key, 'vkn:' + row.vkn);
      continue;
    }
    if (!row.title) continue;
    const numbers = numbersByTitle.get(row.title)!;
    if (!numbers.size) keys.set(row.key, 'title:' + row.title);
    else if (numbers.size === 1) {
      const [only] = numbers;
      if (only && /^\d{10}$/.test(only)) keys.set(row.key, 'vkn:' + only);
    }
  }
  return keys;
}
