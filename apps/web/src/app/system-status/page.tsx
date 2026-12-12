import { requirePermission } from '@/lib/server/auth/page-guard';
import { DashboardClient } from '../dashboard-client';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sistem Durumu' };

export default async function SystemStatusPage() {
  const gate = await requirePermission('view');
  if (!gate.ok) return gate.element;
  return <DashboardClient systemStatus />;
}
