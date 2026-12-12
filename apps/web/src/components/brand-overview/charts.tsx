'use client';

import { Help } from '@/components/field-help';
import { useId, useState } from 'react';
import type { Overview } from '@/lib/server/overview';
import { formatNumber as count } from '@/lib/format';
import { marketName, money, pct, shortDate, storeKey, storeUrl, type Detail } from './details';
import css from './overview.module.css';

export function Trend({ data }: { data: Overview['trend'] }) {
  const [prices, setPrices] = useState(true);
  const [hover, setHover] = useState<number>();
  const id = useId();
  const values = data.map((row) =>
    prices ? (row.price == null ? null : Number(row.price) / 100) : row.sellers,
  );
  const nums = values.filter((x): x is number => x !== null);
  const extent = Math.max(...nums) - Math.min(...nums);
  const step = Math.max(1, Math.ceil(extent / 3));
  const low = Math.max(0, Math.floor(Math.min(...nums)) - (extent === 0 ? 1 : 0));
  const high = low + step * 4;
  const x = (i: number) => (values.length === 1 ? 300 : (600 * i) / (values.length - 1));
  const y = (n: number) => (152 * (high - n)) / (high - low);
  const points = values.flatMap((n, i) => (n === null ? [] : [{ x: x(i), y: y(n) }]));
  const line = points.map((p) => p.x + ',' + p.y).join(' ');
  const cursor = hover ?? values.length - 1;
  const sample = data[cursor];
  const label = sample && (prices ? money(sample.price) : count(sample.sellers));
  const dates = [...new Set([0, 0.25, 0.5, 0.75, 1].map((v) => Math.round(v * (values.length - 1))))];
  return (
    <section className={css.box}>
      <header className={css.heading}>
        <div>
          <h2>
            {prices ? 'Ortalama Buybox fiyatı' : 'Aktif satıcı sayısı'}
            <Help
              label={prices ? 'Ortalama buybox fiyatı' : 'Aktif satıcı sayısı'}
              text={
                prices
                  ? 'Her günün sonunda ürünlerde öne çıkan tekliflerin ortalama fiyatı. Fiyatı bilinmeyen kartlar hesaba katılmaz.'
                  : 'Gün sonunda teklifi olan farklı firmaların sayısı. Birden fazla üründe görülen firma bir kez sayılır.'
              }
            />
          </h2>
        </div>
        <div className={css.tabs}>
          {['Fiyat', 'Satıcı'].map((tab, i) => (
            <button key={tab} aria-pressed={prices === (i === 0)} onClick={() => setPrices(i === 0)}>
              {tab}
            </button>
          ))}
        </div>
      </header>
      {!points.length ? (
        <p className={css.empty}>Seçili dönemde ölçüm yok.</p>
      ) : (
        <>
          <div className={css.readout} aria-live="polite">
            {label}
            <small>{shortDate(sample!.at)}</small>
          </div>
          <div className={css.chart} data-price={prices}>
            <div className={css.axis}>
              {[4, 3, 2, 1, 0].map((n) => (
                <span key={n}>
                  {prices ? '₺' : ''}
                  {count(low + n * step)}
                </span>
              ))}
            </div>
            <div
              className={css.graph}
              role="slider"
              tabIndex={0}
              aria-label="Grafikte tarih seç"
              aria-valuemin={1}
              aria-valuemax={values.length}
              aria-valuenow={cursor + 1}
              aria-valuetext={shortDate(sample!.at) + ' · ' + label}
              onKeyDown={(event) => {
                const move: Record<string, number> = {
                  ArrowRight: cursor + 1,
                  ArrowLeft: cursor - 1,
                  Home: 0,
                  End: values.length - 1,
                };
                const next = move[event.key];
                if (next != null) {
                  event.preventDefault();
                  setHover(Math.min(values.length - 1, Math.max(0, next)));
                }
              }}
              onPointerMove={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                setHover(
                  Math.max(
                    0,
                    Math.min(
                      values.length - 1,
                      Math.round(((event.clientX - rect.left) / rect.width) * (values.length - 1)),
                    ),
                  ),
                );
              }}
              onPointerLeave={() => setHover(undefined)}
              onBlur={() => setHover(undefined)}
            >
              <svg
                viewBox="0 0 600 152"
                width="100%"
                height="100%"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id={id} x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="currentColor" stopOpacity=".24" />
                    <stop offset="100%" stopColor="currentColor" stopOpacity=".01" />
                  </linearGradient>
                </defs>
                {[0, 38, 76, 114, 152].map((t) => (
                  <line
                    key={t}
                    x1="0"
                    x2="600"
                    y1={t}
                    y2={t}
                    stroke="var(--color-border)"
                    strokeDasharray="4 4"
                  />
                ))}
                <polygon
                  points={points[0]!.x + ',152 ' + line + ' ' + points.at(-1)!.x + ',152'}
                  fill={'url(#' + id + ')'}
                />
                <polyline
                  points={line}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {hover !== undefined && (
                  <line
                    x1={x(cursor)}
                    x2={x(cursor)}
                    y1="0"
                    y2="152"
                    stroke="currentColor"
                    strokeDasharray="3 3"
                  />
                )}
              </svg>
              {values[cursor] != null && (
                <span
                  className={css.dot}
                  style={{ left: x(cursor) / 6 + '%', top: y(values[cursor]!) / 1.52 + '%' }}
                />
              )}
              <div className={css.dates}>
                {dates.map((i) => (
                  <span key={i} style={{ left: x(i) / 6 + '%' }}>
                    {shortDate(data[i]!.at)}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

const colors = ['#507ded', '#16b3a3', '#f4ad47', '#a185e9', '#ea758b', '#98a8c3'];
export function Share({ report, show }: { report: Overview; show: (value: Detail) => void }) {
  const { buybox } = report;
  const total = buybox.reduce((sum, b) => sum + b.wins, 0);
  const rows = buybox.map((b) => ({
    title: b.store.name,
    note: marketName(b.store.market) + ' · ' + count(b.wins) + ' kez ilk sırada',
    href: storeUrl(b.store, report),
    value: pct((b.wins * 100) / total),
  }));
  const parts = buybox.slice(0, 5).map((b) => ({
    name: b.store.name,
    wins: b.wins,
    href: storeUrl(b.store, report),
    key: storeKey(b.store),
  }));
  if (buybox.length > 5)
    parts.push({
      name: 'Diğer mağazalar',
      wins: buybox.slice(5).reduce((s, r) => s + r.wins, 0),
      key: 'other',
      href: '',
    });
  let offset = 0;
  const stops = parts.map((part, i) => {
    const begin = offset;
    offset += (part.wins / total) * 100;
    return colors[i] + ' ' + begin + '% ' + offset + '%';
  });
  const all = () =>
    show({
      title: 'Buybox payı',
      hint: 'Her taramada ilk sırada görünen mağaza bir kez sayılır. Satış adedini göstermez.',
      rows,
    });
  return (
    <section className={css.box}>
      <header className={css.heading}>
        <div>
          <h2>
            Buybox payı
            <Help
              label="Buybox payı"
              text="Seçilen dönemde mağazanın ilk sırada göründüğü kayıtların tüm geçerli buybox kayıtlarına oranı. Satılan adedi veya ciroyu göstermez."
            />
          </h2>
        </div>
        {!!total && (
          <button onClick={all} className={css.link}>
            Tümü →
          </button>
        )}
      </header>
      {total ? (
        <div className={css.shares}>
          <button
            className={css.donut}
            onClick={all}
            style={{ background: 'conic-gradient(' + stops.join(',') + ')' }}
          >
            <span>
              <strong>{count(buybox.length)}</strong>mağaza
            </span>
          </button>
          <div className={css.legend}>
            {parts.map((part, i) => {
              const contents = (
                <>
                  <i style={{ backgroundColor: colors[i] }} />
                  <span>{part.name}</span>
                  <strong>{pct((100 * part.wins) / total)}</strong>
                </>
              );
              return part.href ? (
                <a key={part.key} title={part.name} href={part.href}>
                  {contents}
                </a>
              ) : (
                <button key={part.key} onClick={() => show({ title: part.name, rows: rows.slice(5) })}>
                  {contents}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <p className={css.empty}>Bu dönemde Buybox kaydı yok.</p>
      )}
      {!!total && <p className={css.foot}>{count(total)} fiyat gözlemine dayanır. Satış payını göstermez.</p>}
    </section>
  );
}
