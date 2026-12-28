'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Help } from '@/components/field-help';
import type { Overview } from '@/lib/server/overview';
import { marketName, money, pct, productUrl, type Detail } from './details';
import css from './overview.module.css';

export function BuyboxPrices({
  report,
  query,
  show,
}: {
  report: Overview['prices'];
  query: string;
  show: (detail: Detail) => void;
}) {
  const [psf, setPsf] = useState(false);
  const alarms = report.rows.filter((x) => x.psf?.alarm).sort((a, b) => b.psf!.discount - a.psf!.discount);
  const losses = report.rows.filter((x) => x.loss !== null).sort((a, b) => Number(a.loss) - Number(b.loss));
  const rows = (psf ? alarms : losses).map((r) => ({
    title: r.name,
    href: productUrl(r.id, query),
    note: [
      marketName(r.market),
      r.seller || 'Satıcı bilinmiyor',
      'Buybox ' + money(psf ? r.effective : r.price),
      psf
        ? 'PSF ' +
          money(r.reference) +
          ' · ' +
          (r.psf!.override ? 'Ürüne özel ' : 'Genel ') +
          pct(r.psf!.threshold)
        : 'Ürün maliyeti ' + money(r.cost) + ' · Diğer giderler ' + money(r.expenses),
    ].join(' · '),
    value: psf ? pct(-r.psf!.discount) : money(r.loss),
  }));
  const missing = psf ? report.missingPsf : report.missingCost;
  return (
    <section className={css.box}>
      <header className={css.heading}>
        <h2>
          Fiyat ihlalleri{' '}
          <Help
            label="Fiyat ihlalleri"
            text="Dönem sonundaki son geçerli Buybox esas alınır. Tahmini zarar, raf fiyatından ürün maliyeti, komisyon, kargo, operasyon ve sabit satış bedeli çıkarılarak hesaplanır. PSF alarmında varsa indirimli fiyat kullanılır. Sınıra eşit fiyat alarm oluşturmaz."
          />
        </h2>
        <div className={css.tabs}>
          <button aria-pressed={!psf} onClick={() => setPsf(false)}>
            Tahmini zarar ({losses.length})
          </button>
          <button aria-pressed={psf} onClick={() => setPsf(true)}>
            PSF alarmı ({alarms.length})
          </button>
        </div>
      </header>
      <div className="divide-y divide-(--color-border)">
        {rows.slice(0, 5).map((r) => (
          <Link
            key={r.href}
            href={r.href}
            className="flex items-center justify-between gap-4 py-2 hover:underline"
          >
            <span className="min-w-0">
              <strong className="block truncate text-sm">{r.title}</strong>
              <small className="text-(--color-muted)">{r.note}</small>
            </span>
            <strong className="shrink-0 tabular-nums text-(--color-danger)">{r.value}</strong>
          </Link>
        ))}
        {!rows.length && (
          <p className="py-2 text-sm">
            {psf
              ? 'Toleransın altında Buybox fiyatı bulunmadı.'
              : 'Hesaplanabilen tekliflerde zarar görünmüyor.'}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <small className="text-(--color-muted)">
          {psf ? 'Genel tolerans ' + pct(report.standard) + ' · ' : ''}
          {missing} kartta {psf ? 'PSF veya fiyat' : 'maliyet veya fiyat'} eksik
        </small>
        {rows.length > 5 && (
          <button
            className={css.more}
            onClick={() => show({ title: psf ? 'PSF sapmaları' : 'Zarar görülen Buybox teklifleri', rows })}
          >
            Tümünü gör ({rows.length}) →
          </button>
        )}
      </div>
    </section>
  );
}
