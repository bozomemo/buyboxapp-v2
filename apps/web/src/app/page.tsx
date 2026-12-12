import { requirePermission } from '@/lib/server/auth/page-guard';
import { redirect } from 'next/navigation';
import { configRepo } from '@buybox/db';
import { getAppDb, isBootstrapped } from '@/lib/server/db';
import { readModules } from '@/lib/server/modules';
import { PeriodDashboard } from '@/components/period-dashboard';
import { DashboardClient } from './dashboard-client';

export const dynamic = 'force-dynamic';

async function isSetupComplete(): Promise<boolean> {
  if (!isBootstrapped()) return false;
  try {
    const setting = await configRepo.getAppSetting(getAppDb(), 'setup.completed');
    return setting?.value === 'true';
  } catch {
    return false; // e.g. migrations not yet run against a freshly-chosen database
  }
}

export default async function DashboardPage() {
  const gate = await requirePermission('view');
  if (!gate.ok) return gate.element;
  if (!(await isSetupComplete())) {
    redirect('/setup');
  }

  const modules = await readModules();
  // The period report uses PostgreSQL snapshots. Preserve the existing dashboard
  // and price controls on seller, mixed-module and embedded installations.
  return modules.brand && !modules.seller && getAppDb().dialect === 'postgres'
    ? <PeriodDashboard />
    : <DashboardClient />;
}
