'use client';
import { NativeTable } from '@/components/native-table/native-table';

import { Help } from '@/components/field-help';
import type { Overview } from '@/lib/server/overview';
import { formatNumber as count } from '@/lib/format';
import { POLICY_VERDICT_LABELS } from '@/lib/labels';
import {
  marketName,
  money,
  pct,
  productUrl,
  shortDate,
  storeKey,
  storeUrl,
  type Card,
  type Detail,
} from './details';
import css from './overview.module.css';

type Props = { report: Overview; query: string; cards: Map<string, Card>; show: (d: Detail) => void };
export function Ranking({ report, query, cards, show, sellers = false }: Props & { sellers?: boolean }) {
  const seen = new Set<string>();
  const rows = report.cuts.flatMap((c) => {
    const key = sellers ? storeKey(c.store) : c.product;
    if (seen.has(key)) return [];
    seen.add(key);
    const product = cards.get(c.product)!;
    return [
      {
        href: sellers ? storeUrl(c.store, report) : productUrl(c.product, query),
        title: sellers ? c.store.name : product.name,
        note: [
          marketName(c.store.market),
          sellers ? product.name : c.store.name,
          shortDate(c.at),
          money(c.price) + ' / ' + money(product.psf),
        ].join(' · '),
        value: '−' + pct(c.pct),
        pct: c.pct,
      },
    ];
  });
  const title = sellers ? 'Satıcılar' : 'Ürünler';
  return (
    <section className={css.box}>
      <header className={css.heading}>
        <h2>{title} · İlk 10</h2>
        {rows.length > 0 && (
          <button
            className={css.link}
            onClick={() =>
              show({
                title: 'Tavsiye fiyatın altında · ' + title,
                rows,
                hint: 'Dönemdeki en büyük fark. Gözlenen fiyat ve tavsiye fiyat birlikte gösterilir.',
              })
            }
          >
            Tümü ({count(rows.length)}) →
          </button>
        )}
      </header>
      {rows.slice(0, 10).map((r, i) => (
        <a className={css.rank} key={r.href} title={r.title + ' · ' + r.note} href={r.href}>
          <small>{i + 1}</small>
          <span>{r.title}</span>
          <i>
            <b style={{ width: r.pct + '%' }} />
          </i>
          <strong>{r.value}</strong>
        </a>
      ))}
      {!rows.length && <p className={css.empty}>Toleransın dışında fiyat kaydı yok.</p>}
    </section>
  );
}

export function Comparison({
  report,
  show,
  focus,
  market,
  brand,
  openCards,
  openAlarms,
}: Pick<Props, 'report' | 'show'> & {
  focus: (name: string, code: string) => void;
  market: string;
  brand: string;
  openCards: (title: string, rows: Card[]) => void;
  openAlarms: (title: string, rows: Overview['violations']) => void;
}) {
  const rows = report.markets
    .filter((m) => !market || market === m.code)
    .flatMap((m) => {
      const products = report.cards.filter((p) => p.market === m.code);
      const labels = [...new Set([...report.brands, ...products.map((p) => p.brand)])].filter(
        (b) => !brand || b === brand,
      );
      return (products.length ? labels : ['']).map((label) => {
        const group = products.filter((p) => p.brand === label);
        const ids = new Set(group.map((p) => p.id));
        const alarms = report.violations.filter((a) => ids.has(a.product));
        const sellers = report.sellers.filter((s) => s.store.market === m.code && s.brand === label);
        return { market: m, label, group, alarms, sellers };
      });
    });
  return (
    <section className={css.box}>
      <header className={css.heading}>
        <div>
          <h2>
            Marka ve pazaryeri karşılaştırması
            <Help
              label="Satıcı yetkileri"
              text="Her markanın aktif mağazaları ayrı değerlendirilir. Aynı mağaza bir markada yetkili, diğerinde tanımsız olabilir."
            />
          </h2>
        </div>
      </header>
      <div className={css.tableWrap}>
        <NativeTable gridId="comparison-table-1" className={css.table}>
          <thead>
            <tr>
              {[
                'Marka',
                'Pazaryeri',
                'Ürün kartı',
                'Fiyat ihlali',
                'Mağaza',
                'Yetkili',
                'Yasaklı',
                'Tanımsız',
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const label = r.label || brand || 'Tümü';
              return (
                <tr key={r.market.code + r.label}>
                  <td>
                    {r.group.length && report.brands.includes(r.label) ? (
                      <button className={css.link} onClick={() => focus(r.label, r.market.code)}>
                        {label} ↗
                      </button>
                    ) : (
                      label
                    )}
                  </td>
                  <td>{r.market.name}</td>
                  {!r.group.length ? (
                    <td colSpan={6} className={css.muted}>
                      Veri yok
                    </td>
                  ) : (
                    <>
                      <td>
                        <button
                          className={css.link}
                          onClick={() => openCards(label + ' · ' + r.market.name, r.group)}
                        >
                          {count(r.group.length)}
                        </button>
                      </td>
                      <td>
                        {r.alarms.length ? (
                          <button
                            className={css.red}
                            onClick={() =>
                              openAlarms(label + ' · ' + r.market.name + ' fiyat ihlalleri', r.alarms)
                            }
                          >
                            {count(r.alarms.length)}
                          </button>
                        ) : (
                          '0'
                        )}
                      </td>
                      {['', 'authorised', 'blocked', 'undefined'].map((verdict) => {
                        const list = r.sellers.filter((s) => !verdict || s.verdict === verdict);
                        return (
                          <td key={verdict}>
                            {list.length ? (
                              <button
                                className={css.link}
                                onClick={() =>
                                  show({
                                    title: [
                                      label,
                                      r.market.name,
                                      POLICY_VERDICT_LABELS[verdict] || 'Mağazalar',
                                    ].join(' · '),
                                    rows: list.map((s) => ({
                                      title: s.store.name,
                                      note: label + ' · ' + r.market.name,
                                      value: POLICY_VERDICT_LABELS[s.verdict]!,
                                      href: storeUrl(s.store, report),
                                    })),
                                  })
                                }
                              >
                                {count(list.length)}
                              </button>
                            ) : (
                              '0'
                            )}
                          </td>
                        );
                      })}
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </NativeTable>
      </div>
    </section>
  );
}
