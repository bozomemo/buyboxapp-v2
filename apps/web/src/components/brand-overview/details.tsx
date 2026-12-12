'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon, Search, X } from '@/components/icon';
import { formatMoney, formatNumber as count, formatPercent } from '@/lib/format';
import { MARKETPLACE_LABELS } from '@/lib/labels';
import type { Overview, Store } from '@/lib/server/overview';
import css from './overview.module.css';

export type Item = { title: string; note: string; value: string; href: string };
export type Detail = { title: string; rows: Item[]; hint?: string };
export type Card = Overview['cards'][number];
export const marketName = (code: string) => MARKETPLACE_LABELS[code] ?? code;
export const money = (s: string | null) => formatMoney(s == null ? null : BigInt(s));
export const pct = (n: number) => formatPercent(n);
export const storeKey = (s: Store) => s.market + '::' + s.ref;
export const shortDate = (ms: number, time = false) =>
  new Date(ms).toLocaleString('tr-TR', {
    day: 'numeric',
    month: 'short',
    timeZone: 'Europe/Istanbul',
    ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
export const storeUrl = (s: Pick<Store, 'market' | 'ref'>, report: Overview) =>
  '/competitors/sellers/' +
  encodeURIComponent(s.market) +
  '/' +
  encodeURIComponent(s.ref) +
  '?sinceMs=' +
  report.sinceMs +
  '&untilMs=' +
  report.periodEnd;
export const productUrl = (id: string, query: string) =>
  '/tracked-products/' + encodeURIComponent(id) + '?' + query + '#history-heading';

function normalize(text: string) {
  return text
    .toLowerCase()
    .replaceAll('ı', 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function DetailList({ detail, close }: { detail: Detail; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(0);
  const needle = normalize(term);
  const rows = needle
    ? detail.rows.filter((row) => normalize(row.title + ' ' + row.note + ' ' + row.value).includes(needle))
    : detail.rows;
  const step = 30;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function go(n: number) {
    setPage(n);
    list.current?.scrollTo(0, 0);
  }
  return (
    <dialog
      className={css.dialog}
      ref={dialog}
      aria-labelledby="list-heading"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div>
        <header className={css.heading}>
          <div>
            <h2 id="list-heading">
              {detail.title} · {count(detail.rows.length)}
            </h2>
            {detail.hint && <p>{detail.hint}</p>}
          </div>
          <button className={css.close} onClick={close} aria-label="Listeyi kapat">
            <Icon icon={X} size={20} />
          </button>
        </header>
        <label className={css.search}>
          <Icon icon={Search} />
          <input
            type="search"
            aria-label="Listede ara"
            placeholder="Listede ara"
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
              go(0);
            }}
          />
        </label>
        <div className={css.scroll} ref={list}>
          {rows.slice(page * step, page * step + step).map((row, i) => (
            <a key={i} href={row.href} className={css.item}>
              <span>
                {row.title}
                <small>{row.note}</small>
              </span>
              <strong>{row.value}</strong>
              <span aria-hidden="true">›</span>
            </a>
          ))}
          {!rows.length && (
            <p className={css.empty}>{term ? 'Aramanızla eşleşen kayıt yok.' : 'Bu grupta kayıt yok.'}</p>
          )}
        </div>
        {rows.length > step && (
          <footer className={css.pager}>
            <button onClick={() => go(page - 1)} disabled={!page}>
              Önceki
            </button>
            <span aria-live="polite">
              {count(page * step + 1)}–{count(Math.min(rows.length, (page + 1) * step))} /{' '}
              {count(rows.length)}
            </span>
            <button onClick={() => go(page + 1)} disabled={(page + 1) * step >= rows.length}>
              Sonraki
            </button>
          </footer>
        )}
      </div>
    </dialog>
  );
}
