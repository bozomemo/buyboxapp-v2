import { NextResponse } from 'next/server';
import { brandProductsRepo, configRepo, newId } from '@buybox/db';
import { readAuditThresholds } from '@/lib/server/audit-thresholds';
import { getAppDb } from '@/lib/server/db';
import { withPermission } from '@/lib/server/auth/guard';
type Context = { params: Promise<{ id: string }> };
export const GET = withPermission<Context>('view', async (_req, { params }) => {
  const { id } = await params,
    db = getAppDb();
  if (!(await brandProductsRepo.getBrandProduct(db, id)))
    return NextResponse.json({ error: 'Ürün bulunamadı.' }, { status: 404 });
  const setting = await configRepo.getAppSetting(db, brandProductsRepo.productToleranceKey(id));
  const { thresholds } = await readAuditThresholds();
  return NextResponse.json({
    value: brandProductsRepo.productTolerance(setting?.value),
    defaultValue: thresholds.referenceBelowPct,
  });
});
export const PUT = withPermission<Context>('catalogue.manage', async (req, { params }, auth) => {
  const { id } = await params,
    db = getAppDb(),
    body = await req.json().catch(() => null),
    v = body?.value;
  if (v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100))
    return NextResponse.json({ error: '0 ile 100 arasında bir yüzde girin.' }, { status: 400 });
  if (!(await brandProductsRepo.getBrandProduct(db, id)))
    return NextResponse.json({ error: 'Ürün bulunamadı.' }, { status: 404 });
  await configRepo.setAppSetting(
    db,
    {
      key: brandProductsRepo.productToleranceKey(id),
      value: JSON.stringify(v),
      updatedBy: auth.actor,
      updatedAt: Date.now(),
    },
    newId(),
  );
  return NextResponse.json({ ok: true });
});
