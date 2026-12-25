import { requirePermission } from '@/lib/server/auth/page-guard';
import Report from './report';
export default async function Page() {
  const gate = await requirePermission('view');
  if (!gate.ok) return gate.element;
  return <Report />;
}
