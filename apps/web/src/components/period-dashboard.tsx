'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { DateFilter } from '@/components/brand-date/date-filter';
import { isRange, recentMonth, turkeyDate, type DateRange } from '@/components/brand-date/dates';
import { Icon, Inbox } from '@/components/icon';
import type { Overview } from '@/lib/server/overview';
import { Summary } from './brand-overview/summary';
import { marketName, shortDate } from './brand-overview/details';
import css from './brand-overview/overview.module.css';

type ResponseState = { key: string; data: Overview };
function params(range: DateRange, brand: string, market: string, scope: string) {
  const p = new URLSearchParams(range);
  if (brand) p.set('brand', brand);
  if (market) p.set('market', market);
  if (scope === 'all' || scope === 'linked') p.set('scope', scope);
  return p.toString();
}
export function PeriodDashboard() {
  const url = useSearchParams();
  const from = url.get('from') ?? '',
    to = url.get('to') ?? '';
  const range = isRange(from, to) ? { from, to } : recentMonth();
  const brand = url.get('brand') ?? '',
    market = url.get('market') ?? '';
  const scope = url.get('scope') ?? 'listed';
  const all = scope === 'all';
  const query = params(range, brand, market, scope);
  const [reply, setReply] = useState<ResponseState>();
  const [failure, setFailure] = useState('');
  const [version, refresh] = useState(0);
  const report = reply?.key === query ? reply.data : undefined;
  useEffect(() => {
    const cancel = new AbortController();
    fetch('/api/brand-reports/overview?' + query, { signal: cancel.signal, cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data: Overview = await res.json();
        if (!cancel.signal.aborted) {
          setReply({ key: query, data });
          setFailure('');
        }
      })
      .catch(() => {
        if (!cancel.signal.aborted) setFailure(query);
      });
    return () => cancel.abort();
  }, [query, version]);
  function apply(r: DateRange, b: string, m: string, nextScope = scope) {
    setFailure('');
    window.history.pushState(null, '', '/?' + params(r, b, m, nextScope));
    window.scrollTo(0, 0);
  }
  const current = range.to >= turkeyDate(Date.now());
  const last = report?.cards.reduce((at, c) => Math.max(at, c.scanned ?? 0), 0);
  return (
    <div className={css.panel}>
      <header className={css.top}>
        <div>
          <h1>Marka paneli</h1>
          <div className={css.fresh} aria-live="polite">
            {last ? <span>Son tarama denemesi {shortDate(last, true)}</span> : <span>Dönem sonu özeti</span>}
            {report && current && (!report.autoScan || !!report.stale.length) && (
              <span className={css.notice}>
                {!report.autoScan ? 'Otomatik tarama kapalı' : 'Veriler güncel olmayabilir'}
              </span>
            )}
          </div>
        </div>
        <div className={css.filters}>
          <select
            aria-label="Ürün kapsamı"
            title="İlanlarım, bir ürüne bağlı veya favori kartları kapsar. Her seçimde yalnız takibi açık kartlar hesaplanır."
            value={scope}
            onChange={(e) => apply(range, brand, market, e.target.value)}
          >
            <option value="listed">İlanlarım</option>
            <option value="linked">Sadece eşleşmiş kartlar</option>
            <option value="all">Tüm takip edilen ürünler</option>
          </select>
          <select aria-label="Marka" value={brand} onChange={(e) => apply(range, e.target.value, market)}>
            <option value="">Tüm markalar</option>
            {(reply?.data.brands ?? (brand ? [brand] : [])).map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
          <select aria-label="Pazaryeri" value={market} onChange={(e) => apply(range, brand, e.target.value)}>
            <option value="">Tüm pazaryerleri</option>
            {(reply?.data.markets ?? (market ? [{ code: market, name: marketName(market) }] : [])).map(
              (m) => (
                <option key={m.code} value={m.code}>
                  {m.name}
                </option>
              ),
            )}
          </select>
          <DateFilter range={range} onChange={(r) => apply(r, brand, market)} />
        </div>
      </header>
      {failure === query ? (
        <div className={css.empty} role="alert">
          <p>
            {range.from > turkeyDate(Date.now())
              ? 'Geçmiş bir tarih aralığı seçin.'
              : 'Panel verileri alınamadı.'}
          </p>
          <button
            className={css.link}
            onClick={() => {
              setFailure('');
              refresh((v) => v + 1);
            }}
          >
            Tekrar dene
          </button>
        </div>
      ) : !report ? (
        <div role="status" className={css.empty}>
          Dönem özeti hazırlanıyor…
        </div>
      ) : !report.cards.length ? (
        <div className={css.empty} role="status">
          <Icon icon={Inbox} size={20} />
          <h2>{[brand, market && marketName(market)].filter(Boolean).join(' · ') || 'Ürün kartları'}</h2>
          <p>
            {all
              ? 'Bu seçim için takibi açık ürün kartı yok.'
              : scope === 'linked'
                ? 'Bu seçimde takibi açık, eşleşmiş kart yok.'
                : 'Bu seçimde takibi açık, eşleşmiş veya favori kart yok.'}
          </p>
          {!all && (
            <button className={css.link} onClick={() => apply(range, brand, market, 'all')}>
              Tüm takip edilen ürünleri göster
            </button>
          )}
          <button className={css.link} onClick={() => apply(recentMonth(), '', '', 'listed')}>
            Filtreleri temizle
          </button>
        </div>
      ) : (
        <Summary
          key={query}
          query={query}
          report={report}
          market={market}
          brand={brand}
          focus={(b, m) => apply(range, b, m)}
        />
      )}
    </div>
  );
}
