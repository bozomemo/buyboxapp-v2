'use client';

import { Help } from '@/components/field-help';
import { useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Bell,
  Icon,
  Package,
  ShoppingBag,
  Tags,
  Users,
  type LucideIcon,
} from '@/components/icon';
import { formatNumber as count } from '@/lib/format';
import { FINDING_KIND_LABELS } from '@/lib/labels';
import type { Overview } from '@/lib/server/overview';
import {
  DetailList,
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
import { BuyboxPrices } from './buybox-prices';
import { Trend, Share } from './charts';
import { Ranking, Comparison } from './comparison';
import css from './overview.module.css';

type Alarm = Overview['violations'][number];
type Finding = Overview['findings'][number];
type Props = {
  report: Overview;
  query: string;
  brand: string;
  market: string;
  focus: (brand: string, market: string) => void;
};

const metricHelp: Record<string, string> = {
  'Açık fiyat ihlali':
    'Dönem sonunda fiyat sınırlarının dışında kalan kayıtlar. Net değişim, dönem sonu ile başlangıcı arasındaki farktır.',
  'Aktif satıcı':
    'Dönem sonundaki son taramada teklif veren satıcılar. Yeni satıcı başta yokken sonda görülen, eski satıcı ise başta varken sonda görülmeyen satıcıdır.',
  'Satışta olmayan ürün':
    'Son kontrolde teklif bulunmayan veya stoğu tükenen kartlar. Henüz kontrol edilmeyenler sayılmaz.',
  'Ürün kartı':
    'İlanlarım, eşleşmiş veya favori kartları kapsar. Her pazaryeri kartı ayrı sayılır. Takibi duraklatılan kartlar tüm kapsamlarda hariç tutulur.',
};

function Metric({
  title,
  icon,
  tone,
  value,
  children,
}: {
  title: string;
  icon: LucideIcon;
  tone: string;
  value: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={css.metric} data-tone={tone}>
      <h2>
        <span className={css.badge}>
          <Icon icon={icon} size={18} />
        </span>
        {title}
        <Help label={title} text={metricHelp[title]} />
      </h2>
      <div className={css.number}>{value}</div>
      <div className={css.sub}>{children}</div>
    </section>
  );
}
function Change({ diff }: { diff: number }) {
  return (
    <small className={css.change} title="Dönem başına göre net değişim">
      {diff > 0 ? '+' : ''}
      {count(diff)} net
    </small>
  );
}
function Task({
  name,
  note,
  value,
  icon,
  tone,
  open,
}: {
  name: string;
  note: string;
  value: number;
  icon: LucideIcon;
  tone: string;
  open: () => void;
}) {
  return (
    <button className={css.task} data-tone={tone} onClick={open}>
      <span className={css.badge}>
        <Icon icon={icon} size={18} />
      </span>
      <span>
        {name}
        <small>{note}</small>
      </span>
      <b>{count(value)}</b>
      <span aria-hidden="true">›</span>
    </button>
  );
}
const age = (a: Alarm, end: number) => {
  const days = Math.floor((end - a.since) / 86400000);
  return days > 0 ? count(days) + ' gün' : '< 1 gün';
};
const deviation = (a: Alarm) =>
  a.pct === null
    ? a.kind === 'belowMin'
      ? 'Altında'
      : 'Üstünde'
    : (a.pct > 0 ? '+' : '−') + pct(Math.abs(a.pct));
export function Summary({ report, query, brand, market, focus }: Props) {
  const [detail, show] = useState<Detail>();
  const [biggest, setBiggest] = useState(false);
  const { cohorts, violations, findings, periodEnd, sinceMs } = report;
  const cards = new Map(report.cards.map((c) => [c.id, c]));
  const under = violations.filter((a) => a.kind === 'belowMin');
  const over = violations.filter((a) => a.kind === 'aboveMax');
  const sorted = biggest
    ? [...violations].sort((a, b) => Math.abs(b.pct ?? 0) - Math.abs(a.pct ?? 0))
    : violations;
  const empty = report.cards.filter((c) => c.available === false);
  const noOffer = empty.filter((c) => !c.offered);
  const soldOut = empty.filter((c) => c.offered);
  const added = report.cards.filter((c) => c.added >= sinceMs);
  const lost = empty.filter((c) => c.before === true);
  const restored = report.cards.filter((c) => c.before === false && c.available === true);
  const unobserved = report.cards.filter((c) => c.available === null);
  const withPrice = report.cards.filter((c) => c.psf && BigInt(c.psf) > 0n);
  const tracking = report.cards.filter((c) => c.tracking);
  const persistent = findings.filter((f) => f.kind === 'persistentUndercut');
  const discounts = findings.filter((f) => f.kind === 'belowReferencePrice');
  const checks = findings.filter((f) => f.kind === 'brandRefDisagreement' || f.kind === 'unrelatedCategory');
  const unknown = new Set(
    report.sellers.filter((s) => s.verdict === 'undefined').map((s) => storeKey(s.store)),
  );
  const toCheck = cohorts.new?.filter((firm) => firm.some((s) => unknown.has(storeKey(s))));
  const firmList = (key: keyof typeof cohorts) => '/watched-brands/sellers?' + query + '&cohort=' + key;
  const product = (id: string) => productUrl(id, query);
  const openCards = (title: string, rows: Card[]) =>
    show({
      title,
      rows: rows.map((c) => ({
        title: c.name,
        note: [
          c.brand,
          marketName(c.market),
          c.tracking ? 'Takipte' : 'Takip duraklatıldı',
          c.scanned ? shortDate(c.scanned) : 'Tarama yok',
        ].join(' · '),
        value: c.available === false ? (c.offered ? 'Stok yok' : 'Teklif yok') : money(c.price),
        href: product(c.id),
      })),
      hint: 'Yalnız takibi açık kartlar sayılır. Dönem sonuna kadar alınan son geçerli tarama esas alınır.',
    });
  const openAlarms = (title: string, rows: Alarm[]) =>
    show({
      title,
      rows: rows.map((a) => {
        const c = cards.get(a.product)!;
        return {
          title: c.name,
          note: [
            a.seller || 'Mağaza bilinmiyor',
            marketName(c.market),
            (a.kind === 'belowMin' ? 'Alt sınır ' : 'Üst sınır ') + money(a.limit),
            age(a, periodEnd),
          ].join(' · '),
          value: money(a.price) + '  ' + deviation(a),
          href: product(c.id),
        };
      }),
    });
  const openFindings = (title: string, rows: Finding[]) =>
    show({
      title,
      hint:
        'Seçili dönem ve kapsam için hesaplanan bulguların ' +
        count(rows.filter((f) => f.basis === 'stated').length) +
        ' tanesi kayıtlı kurala, ' +
        count(rows.filter((f) => f.basis === 'measured').length) +
        ' tanesi gözleme dayanıyor.',
      rows: rows.map((f) => ({
        title: f.product ? cards.get(f.product)?.name || f.label : f.seller || f.label,
        note: [
          f.brand,
          marketName(f.market),
          f.product ? f.seller : null,
          shortDate(f.since),
          f.basis === 'stated' ? 'Kayıtlı kurala göre' : 'Gözleme göre',
        ]
          .filter(Boolean)
          .join(' · '),
        value: FINDING_KIND_LABELS[f.kind] || 'Diğer bulgu',
        href: f.product
          ? product(f.product)
          : f.ref
            ? storeUrl({ market: f.market, ref: f.ref }, report)
            : '/watched-brands/findings?watchedBrandId=' + encodeURIComponent(f.brandId ?? ''),
      })),
    });
  const shared = { report, query, cards, show };
  return (
    <>
      <div className={css.kpis}>
        <Metric
          title="Açık fiyat ihlali"
          icon={AlertTriangle}
          tone="red"
          value={
            <>
              <button
                aria-label={count(violations.length) + ' açık fiyat ihlali'}
                onClick={() => openAlarms('Açık fiyat ihlalleri', violations)}
              >
                {count(violations.length)}
              </button>
              <Change diff={violations.length - report.initialViolations} />
            </>
          }
        >
          <button
            className={css.red}
            onClick={() => openAlarms('Alt sınırın altında', under)}
            title="Alt sınırın altında"
          >
            {count(under.length)} düşük fiyat
          </button>
          <button
            className={css.amber}
            onClick={() => openAlarms('Üst sınırın üstünde', over)}
            title="Üst sınırın üzerinde"
          >
            {count(over.length)} yüksek fiyat
          </button>
        </Metric>
        <Metric
          title="Aktif satıcı"
          icon={Users}
          tone="blue"
          value={
            <>
              <a aria-label={count(cohorts.active?.length) + ' aktif satıcı'} href={firmList('active')}>
                {count(cohorts.active?.length)}
              </a>
              {cohorts.start && cohorts.active && (
                <Change diff={cohorts.active.length - cohorts.start.length} />
              )}
            </>
          }
        >
          {cohorts.start ? (
            <>
              <a href={firmList('start')}>Başta {count(cohorts.start.length)}</a>
              <a className={css.green} title="Dönem başında yoktu, sonunda aktif" href={firmList('new')}>
                {count(cohorts.new?.length)} yeni
              </a>
              <a title="Dönem başında aktifti, sonunda yok" href={firmList('old')}>
                {count(cohorts.old?.length)} eski
              </a>
            </>
          ) : (
            'Başlangıç verisi yok'
          )}
        </Metric>
        <Metric
          title="Satışta olmayan ürün"
          icon={ShoppingBag}
          tone="amber"
          value={
            <>
              <button
                aria-label={'Satışta olmayan ' + empty.length + ' ürün'}
                onClick={() => openCards('Satışta olmayan ürünler', empty)}
              >
                {count(empty.length)}
              </button>
              <small>{pct((100 * empty.length) / report.cards.length)}</small>
            </>
          }
        >
          <button onClick={() => openCards('Teklifi olmayan ürünler', noOffer)}>
            {count(noOffer.length)} teklifsiz
          </button>
          <button onClick={() => openCards('Stoku tükenen ürünler', soldOut)}>
            {count(soldOut.length)} stoksuz
          </button>
        </Metric>
        <Metric
          title="Ürün kartı"
          icon={Package}
          tone="teal"
          value={
            <>
              <button
                aria-label={count(report.cards.length) + ' ürün kartı'}
                onClick={() => openCards('Tüm ürün kartları', report.cards)}
              >
                {count(report.cards.length)}
              </button>
              <small>
                <button onClick={() => openCards('Dönemde eklenen ürünler', added)}>
                  {count(added.length)} yeni
                </button>
              </small>
            </>
          }
        >
          <button onClick={() => openCards('Takibi açık ürünler', tracking)}>
            {count(tracking.length)} takipte
          </button>
          <button onClick={() => openCards('Tavsiye fiyatı olan ürünler', withPrice)}>
            {count(withPrice.length)} tavsiye fiyatlı
          </button>
        </Metric>
      </div>
      {!!unobserved.length && (
        <button className={css.link} onClick={() => openCards('Henüz taranmayan ürünler', unobserved)}>
          {count(unobserved.length)} ürün için geçerli tarama yok. Satıcı ve stok bilgileri eksik olabilir. →
        </button>
      )}
      {report.prices && <BuyboxPrices report={report.prices} query={query} show={show} />}
      <div className={css.pair}>
        <section className={css.box}>
          <header className={css.heading}>
            <h2>{report.prices ? 'Alt ve üst sınır ihlalleri' : 'Fiyat ihlalleri'}</h2>
            <div className={css.tabs}>
              <button aria-pressed={!biggest} onClick={() => setBiggest(false)}>
                En uzun süren
              </button>
              <button aria-pressed={biggest} onClick={() => setBiggest(true)}>
                En büyük fark
              </button>
            </div>
          </header>
          {sorted.length ? (
            <>
              <div className={css.alarmHeader}>
                <span>Ürün ve satıcı</span>
                <span>Fiyat</span>
                <span>Sınırdan fark</span>
                <span>Süre</span>
              </div>
              {sorted.slice(0, 5).map((a) => {
                const c = cards.get(a.product)!;
                return (
                  <div key={a.id} className={css.alarm}>
                    <div>
                      <a className={css.product} href={product(c.id)} title={c.name}>
                        {c.name}
                      </a>
                      <small>
                        {a.ref ? (
                          <a href={storeUrl({ market: c.market, ref: a.ref }, report)}>{a.seller || a.ref}</a>
                        ) : (
                          a.seller || 'Bilinmiyor'
                        )}{' '}
                        · {marketName(c.market)}
                      </small>
                    </div>
                    <strong>{money(a.price)}</strong>
                    <span
                      className={css.diff}
                      data-tone={a.kind === 'belowMin' ? 'red' : 'amber'}
                      title={(a.kind === 'belowMin' ? 'Alt sınır ' : 'Üst sınır ') + money(a.limit)}
                    >
                      {deviation(a)}
                    </span>
                    <span>{age(a, periodEnd)}</span>
                  </div>
                );
              })}
              <button className={css.more} onClick={() => openAlarms('Açık fiyat ihlalleri', sorted)}>
                Tüm ihlalleri gör ({count(sorted.length)}) →
              </button>
            </>
          ) : (
            <p className={css.empty}>Bu dönemin sonunda açık fiyat ihlali yok.</p>
          )}
        </section>
        <section className={css.box}>
          <header className={css.heading}>
            <h2>
              İnceleme listesi
              <Help
                label="İnceleme listesi"
                text="Fiyat ve satıcı bulguları seçili dönemdeki tekliflerden hesaplanır. Ürün eşleşmeleri dönem sonundaki kartlara göre değerlendirilir. Bir ürün birden fazla konuda yer alabilir."
              />
            </h2>
            <button className={css.link} onClick={() => openFindings('Dönem bulguları', findings)}>
              {count(findings.length)} dönem bulgusu →
            </button>
          </header>
          <div className={css.tasks}>
            <Task
              name="Sürekli fiyat kırma"
              note="Tekrarlanan düşük fiyat bulguları"
              value={persistent.length}
              icon={Bell}
              tone="red"
              open={() => openFindings('Sürekli fiyat kırma', persistent)}
            />
            <Task
              name="Tavsiye fiyatın altında"
              note="Tolerans sınırını geçen teklifler"
              value={discounts.length}
              icon={Tags}
              tone="amber"
              open={() => openFindings('Tavsiye fiyatın altında', discounts)}
            />
            {toCheck && (
              <Task
                name="Yeni satıcı kontrolü"
                note="Yetkisi henüz tanımlanmayan firmalar"
                value={toCheck.length}
                icon={Users}
                tone="blue"
                open={() =>
                  show({
                    title: 'Yetkisi tanımlanmayan yeni satıcılar',
                    rows: toCheck.map((firm) => {
                      const s = firm.find((s) => unknown.has(storeKey(s)))!;
                      return {
                        title: s.name,
                        note: firm.map((s) => marketName(s.market)).join(' · '),
                        value: 'Tanımsız',
                        href: storeUrl(s, report),
                      };
                    }),
                  })
                }
              />
            )}
            <Task
              name="Ürün eşleşmesi"
              note="Marka veya kategori uyuşmazlıkları"
              value={checks.length}
              icon={Package}
              tone="teal"
              open={() => openFindings('Ürün eşleşmesi', checks)}
            />
          </div>
        </section>
      </div>
      <div className={css.pair}>
        <Trend data={report.trend} />
        <Share report={report} show={show} />
      </div>
      {cohorts.start && (
        <div className={css.movement}>
          <b>Dönem başından sonuna</b>
          <button onClick={() => openCards('Satıştan kalkan ürünler', lost)}>
            {count(lost.length)} ürün satıştan kalktı →
          </button>
          <button onClick={() => openCards('Yeniden satışta', restored)}>
            {count(restored.length)} ürün yeniden satışa çıktı →
          </button>
        </div>
      )}
      <Comparison
        openCards={openCards}
        openAlarms={openAlarms}
        report={report}
        show={show}
        brand={brand}
        market={market}
        focus={focus}
      />
      <div className={css.sectionTitle}>
        <h2>Tavsiye fiyatın en çok altına inenler</h2>
        <p>
          Tavsiye fiyat kapsamı {count(withPrice.length)} / {count(report.cards.length)} kart · %
          {Math.floor((withPrice.length * 100) / report.cards.length)}. Sıralama, toleransı aşan en düşük raf
          fiyatına göre yapılır.
        </p>
      </div>
      <div className={css.ranks}>
        <Ranking {...shared} />
        <Ranking {...shared} sellers />
      </div>
      {detail && <DetailList detail={detail} close={() => show(undefined)} />}
    </>
  );
}
