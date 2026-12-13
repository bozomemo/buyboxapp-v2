import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/server/auth/page-guard';
export default async function ListingsShortcut({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requirePermission('view');
  if (!gate.ok) return gate.element;
  const params = new URLSearchParams();
  for (const [key, v] of Object.entries(await searchParams)) {
    if (typeof v === 'string') params.set(key, v);
  }
  redirect('/brand/listings' + (params.size ? '?' + params : ''));
}
