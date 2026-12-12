'use client';
import { Help } from '@/components/field-help';
import { useEffect, useState } from 'react';
import { PermissionFieldset } from '@/lib/permissions';
import { Button } from '@/components/ui';
export function ToleranceEditor({ id }: { id: string }) {
  const [draft, setDraft] = useState(''),
    [defaultValue, setDefault] = useState<number>(),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const url = '/api/brand-products/' + encodeURIComponent(id) + '/tolerance';
  useEffect(() => {
    const ac = new AbortController();
    setDefault(undefined);
    setMessage('');
    fetch(url, { signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (!ac.signal.aborted) {
          setDraft(data.value == null ? '' : String(data.value));
          setDefault(data.defaultValue);
        }
      })
      .catch(() => {
        if (!ac.signal.aborted) setMessage('Tolerans okunamadı.');
      });
    return () => ac.abort();
  }, [url]);
  async function save() {
    const value = draft.trim() === '' ? null : Number(draft.trim().replace(',', '.'));
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 100)) {
      setMessage('0 ile 100 arasında bir yüzde girin.');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value }),
      });
      setMessage(r.ok ? 'Kaydedildi.' : 'Kaydedilemedi.');
    } catch {
      setMessage('Kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <PermissionFieldset permission="catalogue.manage">
      <div className="flex flex-wrap items-end gap-3">
        <span className="text-sm">
          <label htmlFor="stock-psf-tolerance">PSF toleransı (%)</label>
          <Help
            label="PSF toleransı"
            text="Bu ürün için izin verilen tavsiye fiyat sapması. Buraya girilen oran Denetim Bulguları ayarının yerine geçer. Boş bırakırsanız genel oran kullanılır."
          />
          <input
            id="stock-psf-tolerance"
            className="ml-2 w-24 rounded border border-(--color-border) bg-(--color-surface) px-2 py-1"
            inputMode="decimal"
            value={draft}
            placeholder={String(defaultValue ?? '')}
            onChange={(e) => {
              setDraft(e.target.value);
              setMessage('');
            }}
          />
        </span>
        <Button type="button" disabled={busy || defaultValue === undefined} onClick={save}>
          Kaydet
        </Button>
        <small>{defaultValue === undefined ? '' : 'Varsayılan %' + defaultValue}</small>
        <span role="status">{message}</span>
      </div>
    </PermissionFieldset>
  );
}
