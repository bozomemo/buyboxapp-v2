'use client';

import { useEffect, useRef, useState } from 'react';
import { useCan } from '@/lib/permissions';
import { Button, Select, TextInput } from '@/components/ui';

type Stock = { id: string; name: string; barcode: string | null };

export function QuickPsfAction({
  trackedId,
  stockId,
  label,
  onSaved,
}: {
  trackedId: string;
  stockId: string | null;
  label: string;
  onSaved: () => void;
}) {
  const can = useCan();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<Stock[]>([]);
  const [selected, setSelected] = useState('');
  const [units, setUnits] = useState('1');
  const [psf, setPsf] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || stockId) return;
    const controller = new AbortController();
    setLoading(true);
    setOptions([]);
    setSelected('');
    setError('');
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(
          '/api/brand-products?' + new URLSearchParams({ text: query, limit: '50' }),
          { signal: controller.signal },
        );
        if (!response.ok) throw new Error('Stok ürünleri yüklenemedi.');
        const data = await response.json();
        if (!controller.signal.aborted) setOptions(data.products);
      } catch {
        if (!controller.signal.aborted) setError('Stok ürünleri yüklenemedi.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query, stockId]);

  if (!can('catalogue.manage')) return <span>{stockId ? 'PSF eksik' : 'Stok bağlantısı yok'}</span>;
  const action = stockId ? 'PSF gir' : 'Stok ürününe bağla';
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        type="button"
        className="text-(--color-accent) hover:underline"
        onClick={() => {
          setError('');
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        {action}
      </Button>
      <dialog
        ref={dialog}
        aria-label={action}
        onClose={() => setOpen(false)}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        className="fixed inset-0 m-auto w-[min(28rem,95vw)] rounded-lg bg-(--color-surface) p-5 text-left text-(--color-text) shadow-xl backdrop:bg-black/40"
      >
        <form
          className="grid gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            setError('');
            try {
              const url =
                '/api/brand-products/' + encodeURIComponent(stockId || selected) + (stockId ? '' : '/cards');
              const response = await fetch(url, {
                method: stockId ? 'PATCH' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(
                  stockId
                    ? { referencePrice: psf }
                    : { trackedProductId: trackedId, unitMultiplier: Number(units) },
                ),
              });
              if (!response.ok) throw new Error((await response.json()).error || 'Kaydedilemedi.');
              dialog.current?.close();
              onSaved();
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Kaydedilemedi.');
            } finally {
              setBusy(false);
            }
          }}
        >
          <strong>{action}</strong>
          <p className="whitespace-normal">{label}</p>
          {stockId ? (
            <label>
              Birim PSF (TL)
              <TextInput required inputMode="decimal" value={psf} onChange={(e) => setPsf(e.target.value)} />
            </label>
          ) : (
            <>
              <label>
                Stok adı veya barkodu
                <TextInput value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              <label>
                Stok ürünü
                <Select
                  required
                  className="block w-full"
                  value={selected}
                  onChange={(e) => setSelected(e.target.value)}
                  options={[
                    {
                      value: '',
                      label: loading ? 'Aranıyor…' : options.length ? 'Ürün seçin' : 'Ürün bulunamadı',
                    },
                    ...options.map((p) => ({
                      value: p.id,
                      label: (p.name + ' ' + (p.barcode ?? '')).trim(),
                    })),
                  ]}
                />
              </label>
              <label>
                Paketteki adet
                <TextInput
                  required
                  type="number"
                  min="1"
                  step="1"
                  value={units}
                  onChange={(e) => setUnits(e.target.value)}
                />
              </label>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" disabled={busy} onClick={() => dialog.current?.close()}>
              Vazgeç
            </Button>
            <Button type="submit" disabled={busy || (!stockId && !selected)}>
              Kaydet
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
