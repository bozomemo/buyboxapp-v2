import Link from 'next/link';
import { BrandListingsClient } from './listings-client';
import { requirePermission } from '@/lib/server/auth/page-guard';
import { queryListings, type ListingParams } from '@/app/brand/listings/query-listings';
import { comparator, readSort } from './columns';
import { NativeListings } from './native-listings';

export const dynamic = 'force-dynamic';
export default async function BrandListingsPage({
  searchParams,
}: {
  searchParams: Promise<ListingParams & { sort?: string; size?: string }>;
}) {
  const gate = await requirePermission('view');
  if (!gate.ok) return gate.element;
  const params = await searchParams;
  if (params.view === 'cards')
    return (
      <>
        <Link className="mb-3 inline-block text-sm hover:underline" href="/brand/listings">
          ← Ürün görünümü
        </Link>
        <BrandListingsClient />
      </>
    );
  const sort = readSort(params.sort);
  const limit = [15, 30, 50, 100].find((n) => String(n) === params.size) ?? 30;
  const result = await queryListings(params, limit, sort ? comparator(sort) : undefined);
  return (
    <NativeListings
      {...result}
      sort={sort}
      initialPanel={params.panel === 'filters' ? 'filters' : params.panel === 'columns' ? 'columns' : null}
    />
  );
}
