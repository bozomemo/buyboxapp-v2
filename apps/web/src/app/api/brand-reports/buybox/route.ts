import { withPermission, type AuthContext } from '@/lib/server/auth/guard';
import { getAppDb } from '@/lib/server/db';
import { configRepo, newId } from '@buybox/db';
import { selectedCards, dailyReports, workbook, reportRecipient, reportKey, reportMail } from '@buybox/jobs';
import { isRange, turkeyDate } from '@/components/brand-date/dates';
import { sql } from 'drizzle-orm';
const bad = (message: string) => Response.json({ message }, { status: 400 });
export const GET = withPermission('view', async (request: Request) => {
  const db = getAppDb(),
    q = new URL(request.url).searchParams;
  const from = q.get('from') ?? '',
    to = q.get('to') ?? '';
  if (!isRange(from, to) || to > turkeyDate(Date.now()) || Date.parse(to) - Date.parse(from) > 30 * 86400000)
    return bad('En fazla 31 gün seçin. Bitiş tarihi bugünü geçemez.');
  if (db.dialect !== 'postgres') return bad('Buybox raporu PostgreSQL gerektirir.');
  const ids = await selectedCards(db);
  const days = await dailyReports(db, ids, from, to);
  if (q.has('excel')) {
    if (!days.length) return bad('Rapor boş.');
    return new Response(new Uint8Array(await workbook(days)), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="Buybox-' + from + '-' + to + '.xlsx"',
        'Cache-Control': 'private, no-store',
      },
    });
  }
  return Response.json(
    { days, recipient: reportRecipient((await configRepo.getAppSetting(db, reportMail))?.value) },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
});
async function save(key: string, value: string, auth: AuthContext) {
  await configRepo.setAppSetting(
    getAppDb(),
    { key, value, updatedAt: Date.now(), updatedBy: auth.actor },
    newId(),
  );
  return Response.json({ ok: true });
}
export const PATCH = withPermission(
  'settings.manage',
  async (req: Request, _: unknown, auth: AuthContext) => {
    const body = await req.json().catch(() => null);
    if (typeof body?.enabled !== 'boolean') return bad('Ayar geçersiz.');
    const recipient = reportRecipient(body.recipient);
    if (body.enabled && !recipient) return bad('Geçerli bir alıcı adresi girin.');
    return save(reportMail, body.enabled && recipient ? recipient : 'off', auth);
  },
);
export const POST = withPermission(
  'catalogue.manage',
  async (req: Request, _: unknown, auth: AuthContext) => {
    const data = await req.json().catch(() => null);
    if (
      !Array.isArray(data?.ids) ||
      !data.ids.length ||
      !data.ids.every((id: unknown) => typeof id === 'string' && id.length <= 64) ||
      typeof data.add !== 'boolean'
    )
      return bad('Kart seçin.');
    const db = getAppDb(),
      ids = new Set(await selectedCards(db)),
      change = new Set<string>(data.ids);
    if (db.dialect !== 'postgres') return bad('PostgreSQL gerekli.');
    if (data.add) {
      const list = sql.join(
        [...change].map((id) => sql`${id}`),
        sql`,`,
      );
      const valid = await db.db.execute(
        sql`SELECT id FROM tracked_products WHERE id IN (${list}) AND (is_favourite OR id IN (SELECT tracked_product_id FROM brand_product_cards))`,
      );
      if (valid.rows.length !== change.size) return bad('İlan kartlarını yenileyin.');
    }
    for (const id of change) {
      if (data.add) ids.add(id);
      else ids.delete(id);
    }
    if (ids.size > 50) return bad('En fazla 50 pazaryeri kartı seçin.');
    return save(reportKey, JSON.stringify([...ids]), auth);
  },
);
