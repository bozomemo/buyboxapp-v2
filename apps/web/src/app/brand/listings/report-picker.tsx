'use client';
import { useRef, useState } from 'react';
import { Button, buttonClass } from '@/components/ui';
import type { ListingRow } from './listings-data';

export function ReportPicker({ rows }: { rows: ListingRow[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const groups = rows
    .map((row) => ({
      id: row.id,
      name: row.name,
      cards: row.lanes.flatMap((lane) => (lane.trackedId ? [{ ...lane, trackedId: lane.trackedId }] : [])),
    }))
    .filter((group) => group.cards.length);
  const cards = groups.flatMap((g) => g.cards);
  const chosen = cards.filter((c) => selected.has(c.trackedId));
  const markets = [...new Set(cards.map((c) => c.market))];

  function open(add: boolean) {
    setMessage('');
    setError('');
    setAdding(add);
    setSelected(new Set(cards.length === 1 ? [cards[0]!.trackedId] : []));
    dialog.current?.showModal();
  }
  function select(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  async function save() {
    if (busy || !chosen.length) return;
    setBusy(true);
    setError('');
    try {
      const ids = chosen.map((c) => c.trackedId);
      const res = await fetch('/api/brand-reports/buybox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, add: adding }),
      });
      if (!res.ok) {
        const body = await res.json();
        setError(body.message ?? body.error ?? 'Seçim kaydedilemedi.');
        return;
      }
      setMessage(adding ? 'Rapor seçimi kaydedildi.' : 'Seçilen kartlar rapordan çıkarıldı.');
      dialog.current?.close();
    } catch {
      setError('Seçim kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {!!cards.length && (
        <>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => open(true)}>
            Rapora ekle
          </Button>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => open(false)}>
            Rapordan çıkar
          </Button>
        </>
      )}
      <a className={buttonClass('secondary', 'sm')} href="/brand/buybox-report">
        Buybox Raporu
      </a>
      <span role="status">{message}</span>
      <dialog
        ref={dialog}
        aria-labelledby="pick-cards-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.stopPropagation();
        }}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        className="m-auto w-[min(94vw,34rem)] rounded-xl border border-(--color-border) bg-(--color-surface) p-5 text-left text-sm text-(--color-text) shadow-xl backdrop:bg-black/40"
      >
        <h2 id="pick-cards-title" className="text-base font-semibold">
          {adding ? 'Rapora eklenecek kartlar' : 'Rapordan çıkarılacak kartlar'}
        </h2>
        <fieldset disabled={busy}>
          {cards.length > 1 && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSelected(new Set(cards.map((c) => c.trackedId)))}
              >
                Tümünü seç
              </Button>
              {markets.length > 1 &&
                markets.map((m) => (
                  <Button
                    key={m}
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setSelected(new Set(cards.filter((c) => c.market === m).map((c) => c.trackedId)))
                    }
                  >
                    Sadece {m}
                  </Button>
                ))}
              <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                Temizle
              </Button>
            </div>
          )}
          <div className="my-3 max-h-[48vh] overflow-y-auto">
            {groups.map((g) => (
              <fieldset key={g.id} className="mb-3 min-w-0">
                <legend className="w-full whitespace-normal py-2 font-semibold">{g.name}</legend>
                {g.cards.map((c) => (
                  <label
                    key={c.trackedId}
                    className="flex cursor-pointer items-center gap-3 rounded-lg p-2 hover:bg-(--color-hover) has-checked:bg-(--color-hover)"
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(c.trackedId)}
                      onChange={(e) => select(c.trackedId, e.target.checked)}
                    />
                    <span className="min-w-0">
                      {c.market}
                      <span className="block break-all text-xs text-(--color-muted)">{c.ref}</span>
                    </span>
                    <span className="ml-auto tabular-nums">{c.price}</span>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          {error && (
            <p role="alert" className="my-2 text-(--color-danger)">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-(--color-border) pt-3">
            <span className="mr-auto text-(--color-muted)">
              {chosen.length} / {cards.length} kart
            </span>
            <Button size="sm" variant="secondary" onClick={() => dialog.current?.close()}>
              Vazgeç
            </Button>
            <Button
              size="sm"
              disabled={!chosen.length}
              variant={adding ? 'primary' : 'danger'}
              onClick={save}
            >
              {busy ? 'Kaydediliyor…' : adding ? 'Seçilenleri ekle' : 'Seçilenleri çıkar'}
            </Button>
          </div>
        </fieldset>
      </dialog>
    </>
  );
}
