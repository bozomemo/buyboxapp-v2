import { NextResponse } from 'next/server';
import { extractSharedProps } from '@buybox/adapters';
import { withPermission } from '@/lib/server/auth/guard';
import { getAppDb } from '@/lib/server/db';
import { accountQuery, type StoreAccount } from '@/lib/server/company-directory';
import { readResearchPage } from '@/lib/server/research-page';
import { categories } from '@/lib/seller-research';
import { productPath, researchProducts, researchOffers } from '@/lib/server/seller-research';

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
export const POST = withPermission('catalogue.manage', async (request: Request) => {
  const db = getAppDb();
  if (db.dialect !== 'postgres') return fail('Bu araştırma PostgreSQL gerektirir.', 422);
  if (Number(request.headers.get('content-length')) > 12 * 1024 * 1024)
    return fail('Sayfa dosyası çok büyük.', 413);
  const body = await request.json().catch(() => null);
  const category: unknown = body?.category;
  const page = body?.page;
  const isList = body?.action === 'list';
  const offline = typeof body?.html === 'string';
  let ref = body?.product;
  const merchant = body?.merchant;
  let path: string;
  if (isList) {
    if ((category !== 'cat' && category !== 'dog') || !Number.isInteger(page) || page < 1 || page > 10000)
      return fail('Kategori veya sayfa geçersiz.');
    path = '/' + categories[category] + (page === 1 ? '' : '?pi=' + page);
  } else if (offline) {
    try {
      const p = (extractSharedProps(body.html) as { product: { id?: unknown; contentId?: unknown } }).product;
      ref = String(p.id ?? p.contentId);
      if (!/^\d{1,18}$/.test(ref)) throw Error();
    } catch {
      return fail('Ürün kodu doğrulanamadı.');
    }
    path = '';
  } else {
    const checked = typeof ref === 'string' ? productPath(body?.path, ref) : null;
    if (
      body?.action !== 'product' ||
      !checked ||
      (merchant !== undefined && (typeof merchant !== 'string' || !/^\d{1,18}$/.test(merchant)))
    )
      return fail('Ürün veya mağaza kodu geçersiz.');
    path = checked + (merchant ? '?merchantId=' + merchant : '');
  }
  let html: string;
  if (offline) html = body.html;
  else {
    try {
      const r = await readResearchPage(path);
      if (r.status === 403 || r.status === 429)
        return fail(
          'Trendyol şu anda erişime izin vermiyor (' +
            r.status +
            '). Okunan sonuçlar korundu. Daha sonra tekrar deneyebilir veya kayıtlı HTML dosyalarını yükleyebilirsiniz.',
          503,
        );
      if (r.status === 404 && (!isList || page > 1))
        return NextResponse.json(isList ? { products: [], end: true } : { offers: [], end: true });
      if (!r.ok) return fail('Trendyol erişim hatası (' + r.status + '). Araştırma durdu.', 502);
      html = await r.text();
    } catch (error) {
      if (error instanceof Error && /executable doesn't exist|missing dependencies/i.test(error.message))
        return fail(
          'Sunucuda Trendyol sayfa okuyucusu kurulu değil. Kayıtlı HTML dosyalarını yükleyebilirsiniz.',
          503,
        );
      return fail('Trendyol bağlantısı kurulamadı. Araştırma durdu.', 502);
    }
  }
  try {
    if (isList && (category === 'cat' || category === 'dog'))
      return NextResponse.json(researchProducts(html, category, offline));
    const known = (await db.db.execute<StoreAccount>(accountQuery)).rows;
    return NextResponse.json({ product: ref, ...researchOffers(html, ref, known, merchant, offline) });
  } catch {
    return fail('Sayfa okunamadı veya ürün ya da kategori doğrulanamadı.', 422);
  }
});
