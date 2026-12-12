'use client';

import { useState, type ComponentProps } from 'react';
import type { PriceChart as SharedChart } from '@/components/price-chart';
import { chartScale, yPercent } from '@/lib/price-chart-series';
import { formatMoney, formatDateTime } from '@/lib/format';
import styles from './end-label-chart.module.css';

export function PriceChart({
  timestamps,
  series,
  annotations = [],
  emptyMessage = 'Grafik için yeterli veri yok.',
}: ComponentProps<typeof SharedChart>) {
  const [selected, setSelected] = useState<number | null>(null);
  const scale = chartScale(series.map((s) => s.values));
  const last = timestamps.length - 1;
  if (!scale || last < 0) return <p className={styles.muted}>{emptyMessage}</p>;
  const index = Math.min(selected ?? last, last);
  const firstTime = timestamps[0]!,
    lastTime = timestamps[last]!;
  const x = (i: number) =>
    lastTime === firstTime ? 50 : (100 * (timestamps[i]! - firstTime)) / (lastTime - firstTime);
  const y = (v: bigint) => yPercent(v, scale);
  const lines = series.map((s, j) => {
    const points: string[][] = [];
    let run: string[] = [];
    let end = -1;
    s.values.forEach((v, i) => {
      if (v === null) {
        run = [];
        return;
      }
      if (run.length === 0) points.push(run);
      run.push(x(i) + ',' + y(v));
      end = i;
    });
    return { s, j, points, end, top: end < 0 ? 100 : y(s.values[end]!) };
  });
  // Reserve two label slots even when both offers have exactly the same price.
  const ordered = [...lines].sort((a, b) => a.top - b.top);
  ordered.forEach((line, i) => {
    const upperBound = 90 - 24 * (ordered.length - 1 - i);
    line.top = Math.min(upperBound, Math.max(i ? ordered[i - 1]!.top + 24 : 10, line.top));
  });
  function pointAt(clientX: number, element: HTMLElement) {
    const rect = element.getBoundingClientRect();
    if (!rect.width) return;
    const time = firstTime + ((clientX - rect.left) / rect.width) * (lastTime - firstTime);
    let lo = 0,
      hi = last;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (timestamps[mid]! < time) lo = mid + 1;
      else hi = mid;
    }
    setSelected(lo > 0 && time - timestamps[lo - 1]! < timestamps[lo]! - time ? lo - 1 : lo);
  }
  return (
    <div className={styles.chart}>
      <div className={styles.layout}>
        <div className={styles.axis} aria-hidden="true">
          {[0, 50, 100].map((t) => (
            <span key={t} style={{ top: t + '%' }}>
              {formatMoney(BigInt(Math.round(scale.lo + scale.span * (1 - t / 100))))}
            </span>
          ))}
        </div>
        <div
          className={styles.plot}
          tabIndex={0}
          role="group"
          aria-label="Fiyat geçmişi grafiği. Taramalar arasında gezinmek için sağ ve sol okları kullanın."
          onPointerMove={(e) => pointAt(e.clientX, e.currentTarget)}
          onPointerDown={(e) => pointAt(e.clientX, e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setSelected(Math.max(0, index - 1));
            else if (e.key === 'ArrowRight') setSelected(Math.min(last, index + 1));
            else if (e.key === 'Escape' || e.key === 'End') setSelected(last);
            else if (e.key === 'Home') setSelected(0);
            else return;
            e.preventDefault();
          }}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {[0, 50, 100].map((t) => (
              <line
                key={t}
                x1="0"
                y1={t}
                x2="100"
                y2={t}
                stroke="var(--color-border)"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <line
              x1={x(index)}
              x2={x(index)}
              y1="0"
              y2="100"
              stroke="var(--color-muted)"
              strokeDasharray="2 5"
              vectorEffect="non-scaling-stroke"
            />
            {lines.map(({ s, j, points }) =>
              points
                .filter((p) => p.length > 1)
                .map((p, i) => (
                  <polyline
                    key={s.key + i}
                    fill="none"
                    stroke={j ? 'var(--runner)' : 'var(--winner)'}
                    strokeWidth={j ? 2 : 3}
                    strokeDasharray={j ? '5 4' : undefined}
                    vectorEffect="non-scaling-stroke"
                    points={p.join(' ')}
                  />
                )),
            )}
          </svg>
          {lines.map(({ s, j, end }) =>
            s.values.map((v, i) =>
              v === null ||
              (s.values.length > 60 &&
                i !== index &&
                i !== end &&
                (s.values[i - 1] != null || s.values[i + 1] != null)) ? null : (
                <i
                  key={s.key + i}
                  className={styles.dot}
                  style={{
                    left: x(i) + '%',
                    top: y(v) + '%',
                    color: j ? 'var(--runner)' : 'var(--winner)',
                    background: j ? 'var(--color-surface)' : 'currentColor',
                  }}
                />
              ),
            ),
          )}
        </div>
        <div className={styles.labels}>
          {lines.map(({ j, s, end, top }) => (
            <div
              key={s.key}
              className={styles.tag}
              style={{
                top: top + '%',
                borderColor: j ? 'var(--runner)' : 'var(--winner)',
                borderLeftStyle: j ? 'dashed' : 'solid',
              }}
            >
              <span>{j === 1 ? 'İkinci teklif' : s.label}</span>
              <strong>{formatMoney(s.values[end] ?? null)}</strong>
              {end >= 0 && end !== last && <small>{formatDateTime(timestamps[end])}</small>}
            </div>
          ))}
        </div>
      </div>
      <div className={styles.times}>
        <span>{formatDateTime(firstTime)}</span>
        {last > 0 && <span>{formatDateTime(lastTime)}</span>}
      </div>
      <div className={styles.readout}>
        <strong>{formatDateTime(timestamps[index])}</strong>
        <div>
          {series.map((s, j) => (
            <span key={s.key}>
              {j === 1 ? 'İkinci teklif' : s.label} <b>{formatMoney(s.values[index] ?? null)}</b>
            </span>
          ))}
        </div>
        <div>
          {annotations.map((a) => (
            <span key={a.label}>
              {a.label} <b>{a.values[index] ?? '—'}</b>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
