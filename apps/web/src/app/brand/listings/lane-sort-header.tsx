'use client';

import { LaneSortHeader as SortHeader } from '@/components/native-table/lane-sort-header';
import { labels, type Id, type Sort } from './columns';

const extremes: Partial<Record<Id, [string, string]>> = {
  profit: ['En düşük kâr', 'En yüksek kâr'],
  last: ['En eski tarih', 'En yeni tarih'],
  violation: ['En kısa süre', 'En uzun süre'],
  card: ['Alfabetik ilk', 'Alfabetik son'],
  seller: ['Alfabetik ilk', 'Alfabetik son'],
  status: ['Alfabetik ilk', 'Alfabetik son'],
  match: ['Eşleşmeyen öncelikli', 'Eşleşen öncelikli'],
  favourite: ['Favori olmayan öncelikli', 'Favori öncelikli'],
};

export function LaneSortHeader({
  id,
  sort,
  change,
}: {
  id: Id;
  sort: Sort | null;
  change: (sort: Sort | null) => void;
}) {
  return (
    <SortHeader
      id={id}
      label={labels[id]}
      title={id === 'profit' ? labels[id] + ' (TL)' : undefined}
      extremes={extremes[id]}
      sort={sort}
      change={change}
    />
  );
}
