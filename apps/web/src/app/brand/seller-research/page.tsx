import { requirePermission } from '@/lib/server/auth/page-guard';
import { ResearchClient } from './research-client';
export const dynamic = 'force-dynamic';
export default async function SellerResearchPage() {
  const gate = await requirePermission('catalogue.manage');
  if (!gate.ok) return gate.element;
  return <ResearchClient />;
}
