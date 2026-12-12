'use client';
import { useEffect, useRef, useState } from 'react';
import { isRange, recent, type DateRange } from './dates';
import css from './range.module.css';

const labels = ['Bugün', 'Dün', 'Son 3 Gün', 'Son 1 Hafta', 'Son 1 Ay'];
function presets() {
  const now = Date.now();
  const monthEnd = new Date(recent(1, now).to + 'T00:00:00Z');
  const start = new Date(monthEnd);
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() - 1);
  const previousLast = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  start.setUTCDate(Math.min(monthEnd.getUTCDate(), previousLast) + 1);
  return [
    recent(1, now),
    recent(1, now - 86400000),
    recent(3, now),
    recent(7, now),
    { from: start.toISOString().slice(0, 10), to: recent(1, now).to },
  ];
}
const display = (s: string) => s.split('-').reverse().join('.');
export function DateFilter({ range, onChange }: { range: DateRange; onChange: (r: DateRange) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(range);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  function apply(next: DateRange) {
    onChange(next);
    setOpen(false);
    trigger.current?.focus();
  }
  return (
    <div
      ref={root}
      className={css.root}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={'Dönem: ' + display(range.from) + ' – ' + display(range.to)}
        className={css.trigger}
        onClick={() => {
          setDraft(range);
          setOpen(!open);
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="18" height="16" rx="3" />
          <path d="M7 3v5m10-5v5M3 11h18" />
        </svg>
        {display(range.from)} — {display(range.to)}
      </button>
      {open && (
        <div role="dialog" aria-label="Dönem seçimi" className={css.popup}>
          <div className={css.presets}>
            {presets().map((r, i) => (
              <button
                type="button"
                key={labels[i]}
                aria-pressed={r.from === draft.from && r.to === draft.to}
                onClick={() => apply(r)}
              >
                {labels[i]}
              </button>
            ))}
          </div>
          <div className={css.dates}>
            {(['from', 'to'] as const).map((k, i) => (
              <label key={k}>
                {i ? 'Bitiş' : 'Başlangıç'}
                <input
                  type="date"
                  value={draft[k]}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          {draft.from > draft.to && draft.to && (
            <small role="alert">Bitiş tarihi başlangıçtan önce olamaz.</small>
          )}
          <div className={css.actions}>
            <button type="button" title="Varsayılan son 30 güne dön" onClick={() => apply(recent())}>
              Temizle
            </button>
            <button type="button" disabled={!isRange(draft.from, draft.to)} onClick={() => apply(draft)}>
              Uygula
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
