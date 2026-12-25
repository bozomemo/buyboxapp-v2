import { createSmtpTransport, smtpSettingsFromEnv } from '@buybox/adapters';
import { reportRecipient, workbook } from '@buybox/jobs';
import { withPermission } from '@/lib/server/auth/guard';
import { readJsonObject } from '@/lib/server/request-body';
import { loadReport } from '../load-report';

const fail = (message: string, status = 400) => Response.json({ message }, { status });

// A user action, independent of the daily schedule and alert delivery outbox.
export const POST = withPermission('settings.manage', async (request: Request) => {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
    return fail('JSON gerekli.', 415);
  const body = await readJsonObject(request);
  if (!body) return fail('Geçersiz istek.');
  const recipient = reportRecipient(body.recipient);
  if (!recipient || recipient.length > 254 || /[,;\r\n]/.test(recipient))
    return fail('Tek bir geçerli e-posta adresi girin.');
  const expected = body.cards;
  if (
    !Array.isArray(expected) ||
    !expected.length ||
    expected.length > 50 ||
    !expected.every((id) => typeof id === 'string')
  )
    return fail('Raporu yenileyin.');
  const report = await loadReport(body.from, body.to);
  if (report instanceof Response) return report;
  if (!report.days.length) return fail('Rapor boş. Gönderim yapılmadı.');
  const actual = new Set(report.days.map((d) => d.card.id));
  if (
    actual.size !== expected.length ||
    new Set(expected).size !== actual.size ||
    expected.some((id) => !actual.has(id))
  )
    return fail('Rapordaki ürünler değişti. Sayfayı yenileyip listeyi kontrol edin.', 409);
  const smtp = smtpSettingsFromEnv(process.env);
  if (!smtp) return fail('E-posta sunucusu ayarlanmamış.', 409);
  const content = await workbook(report.days);
  const mail = {
    from: smtp.from,
    to: [recipient],
    subject: 'Buybox Raporu · ' + body.from + ' – ' + body.to,
    text: 'Seçtiğiniz döneme ait Buybox raporu ektedir.',
    attachments: [{ filename: report.filename, content }],
  };
  try {
    const transport = await createSmtpTransport(smtp);
    await transport.sendMail(mail);
  } catch {
    return fail('SMTP gönderimi doğrulanamadı. Tekrar denemeden önce alıcıyı kontrol edin.', 502);
  }
  return Response.json({ ok: true });
});
