'use client';
import { useState } from 'react';
import { buttonClass } from '@/components/ui';
export function ReportPicker({ ids }: { ids: string[] }) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  async function save(add: boolean) {
    setBusy(true);
    try {
      const res = await fetch('/api/brand-reports/buybox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, add }),
      });
      setMessage(
        res.ok
          ? add
            ? 'Rapora eklendi'
            : 'Rapordan çıkarıldı'
          : ((await res.json()).message ?? 'Yetkinizi kontrol edin.'),
      );
    } catch {
      setMessage('Seçim kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {ids.length > 0 && (
        <>
          <button disabled={busy} className={buttonClass('secondary', 'sm')} onClick={() => save(true)}>
            Rapora ekle ({ids.length})
          </button>
          <button disabled={busy} className={buttonClass('secondary', 'sm')} onClick={() => save(false)}>
            Rapordan çıkar
          </button>
        </>
      )}
      <a className={buttonClass('secondary', 'sm')} href="/brand/buybox-report">
        Buybox Raporu
      </a>
      <span role="status">{message}</span>
    </>
  );
}
