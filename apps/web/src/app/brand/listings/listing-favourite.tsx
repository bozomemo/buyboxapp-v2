'use client';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { useCan } from '@/lib/permissions';
import type { ListingRow } from './listings-data';
type Lane = ListingRow['lanes'][number];
export function Favourite({ lane }: { lane: Lane }) {
  const can = useCan();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!lane.detail) return <>—</>;
  const active = lane.detail.isFavourite;
  async function toggle() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/tracked-products/favourite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: lane.trackedId, isFavourite: !active }),
      });
      if (!response.ok) throw Error('Favori güncellenemedi.');
      window.location.reload();
    } catch {
      setError('Favori güncellenemedi.');
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        type="button"
        disabled={busy || !can('catalogue.manage')}
        aria-pressed={active}
        aria-label={active ? 'Favoriden çıkar' : 'Favorile'}
        onClick={toggle}
      >
        {active ? '★' : '☆'}
      </Button>
      {error && <small role="alert">{error}</small>}
    </>
  );
}
