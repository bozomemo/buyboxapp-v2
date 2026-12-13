import Link from 'next/link';
import { Favourite } from '@/app/brand/listings/listing-favourite';
import { Icon, ArrowUpRight, Check, Link2, Package } from '@/components/icon';
import type { ListingRow } from '@/app/brand/listings/listings-data';
import { cellText, type Lane, type Id } from './columns';
import css from '@/components/native-table/table.module.css';

export function Cell({ id, row, lane }: { id: Id; row: ListingRow; lane: Lane }) {
  const stockUrl = '/brand/products/' + row.id;
  const url = lane.trackedId ? '/tracked-products/' + lane.trackedId : stockUrl;
  const text = cellText(row, id, lane);
  switch (id) {
    case 'name':
    case 'stockProduct':
      return (
        <div className={css.product}>
          <Link prefetch={false} href={stockUrl}>
            {row.name}
          </Link>
          <small>{row.barcode || 'Barkod yok'}</small>
        </div>
      );
    case 'image':
      return row.image ? (
        <img loading="lazy" className={css.photo} src={row.image} alt={row.name} width={42} height={48} />
      ) : (
        <span className={css.placeholder} title="Görsel yok">
          <Icon icon={Package} size={20} />
        </span>
      );
    case 'category':
      return (
        <>
          {row.category || '—'}
          <small>{row.brand || '—'}</small>
        </>
      );
    case 'stock':
      return (
        <dl className={css.metrics}>
          <dt>Birim</dt>
          <dd>{row.unitPrice}</dd>
          <dt>PSF</dt>
          <dd>{row.referencePrice}</dd>
          <dt>Stok</dt>
          <dd>{row.stock ?? '—'}</dd>
        </dl>
      );
    case 'price':
      return (
        <div className={css.market}>
          <span>
            <i aria-hidden="true" data-market={lane.market}>
              {lane.market === 'Hepsiburada' ? 'hb' : lane.market.charAt(0).toLowerCase()}
            </i>
            {lane.market}
          </span>
          <div>
            <strong>{text}</strong>
            {lane.trackedId && row.stock != null && ['Hepsiburada', 'Trendyol'].includes(lane.market) && (
              <small title="Hepsiburada’da görünen toplam ürün stoku">
                Stok {row.stock}
                {lane.market === 'Trendyol' && ' (HB)'}
              </small>
            )}
          </div>
        </div>
      );
    case 'deviation':
      return (
        <span className={css.delta} data-sign={Math.sign(lane.deviation ?? 0)} title={lane.market}>
          {text}
        </span>
      );
    case 'match':
      return (
        <span className={css.badge} data-linked={!!lane.trackedId}>
          {lane.trackedId && <Icon icon={Check} />}
          {text}
        </span>
      );
    case 'actions':
      return (
        <Link
          prefetch={false}
          className={css.action}
          aria-label={lane.market + ' · ' + (lane.trackedId ? 'Kartı aç' : 'Kart bağla')}
          title={lane.ref}
          href={url}
        >
          {lane.trackedId ? 'Kartı aç' : 'Kart bağla'}
          <Icon icon={lane.trackedId ? ArrowUpRight : Link2} />
        </Link>
      );
    case 'favourite':
      return <Favourite lane={lane} />;
    case 'card':
      if (lane.detail && lane.trackedId)
        return (
          <Link prefetch={false} className={css.action} href={url}>
            {text}
          </Link>
        );
      break;
    case 'violation':
      if (lane.detail?.openViolation)
        return (
          <Link prefetch={false} className={css.action} href="/brand/alerts">
            {text}
          </Link>
        );
      break;
  }
  return <span title={text}>{text}</span>;
}
