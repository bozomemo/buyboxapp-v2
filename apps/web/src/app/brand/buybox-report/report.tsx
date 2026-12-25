'use client';
import { useEffect, useRef, useState } from 'react';
import type { Daily } from '@buybox/jobs';
import { DateFilter } from '@/components/brand-date/date-filter';
import { turkeyDate } from '@/components/brand-date/dates';
import { PermissionFieldset, useCan } from '@/lib/permissions';
import { Button, TextInput, PageHeader, buttonClass } from '@/components/ui';
const api = '/api/brand-reports/buybox';
const money = (n: number | null) =>
  n === null ? '—' : n.toLocaleString('tr-TR', { style: 'currency', currency: 'TRY' });
const pct = (n: number) => n.toLocaleString('tr-TR', { style: 'percent', maximumFractionDigits: 2 });
const yesterday = () => {
  const from = turkeyDate(Date.now() - 86400000);
  return { from, to: from };
};
const style = buttonClass('secondary', 'sm');
function Product({ day: d }: { day: Daily }) {
  const l = d.sellers[0],
    c = d.card;
  let pos = 0;
  const parts = [
    ...d.sellers,
    ...(d.unknown > 1e-9 ? [{ name: 'Teklif yok / gözlenmedi', share: d.unknown }] : []),
  ].map((s, i) => {
    const color = i === d.sellers.length ? '#94a3b8' : 'hsl(' + ((208 + 137 * i) % 360) + ' 66% 48%)';
    const start = pos;
    pos += s.share * 100;
    return { ...s, color, stop: color + ' ' + start + '% ' + pos + '%' };
  });
  return (
    <article className="rounded-xl border border-slate-400/30 p-4 text-sm">
      <header className="flex flex-wrap items-center gap-3">
        <strong className="text-base">{c.name}</strong>
        <span className="capitalize">{c.market}</span>
        <span>{c.ref}</span>
        <time className="ml-auto">{d.date.split('-').reverse().join('.')}</time>
      </header>
      <div className="my-2 flex flex-wrap gap-x-5 opacity-80">
        <span>Barkod {c.barcode ?? '—'}</span>
        <span>PSF {money(c.psf)}</span>
        <span>Günlük en düşük {money(d.min)}</span>
      </div>
      {l && (
        <div className="my-3 rounded-lg bg-blue-500/10 p-3">
          Lider{' '}
          <b>
            {l.name} · {pct(l.share)}
          </b>{' '}
          {l.identity} · En uzun kaldığı fiyat <b>{money(l.price)}</b> (günün {pct(l.priceShare)}’i)
        </div>
      )}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_260px]">
        <div className="overflow-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead>
              <tr>
                {['Saat', 'Buybox', 'Günlük pay', 'Süre', 'Satıcı', 'Ticari unvan'].map((h) => (
                  <th className="whitespace-nowrap p-2" key={h}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.moves.map((m, i) => (
                <tr key={i} className="border-t border-slate-400/20">
                  {[
                    new Date(m.at + 10800000).toISOString().slice(11, 19),
                    money(m.price),
                    pct(m.duration / 86400000),
                    [3600, 60, 1]
                      .map((u, j) =>
                        String(Math.floor(m.duration / 1000 / u) % (j ? 60 : 100)).padStart(2, '0'),
                      )
                      .join(':'),
                    m.name ?? m.seller ?? 'Teklif yok',
                    m.identity ?? '—',
                  ].map((v, j) => (
                    <td className="p-2" key={j}>
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!d.moves.length && <p>Gözlem yok.</p>}
        </div>
        <aside>
          <b>Günlük Buybox payı</b>
          <div
            aria-hidden
            className="mx-auto my-3 size-32 rounded-full"
            style={{ background: 'conic-gradient(' + parts.map((p) => p.stop).join(',') + ')' }}
          />
          {parts.map((s, i) => (
            <div key={i} className="flex items-center gap-2 py-1 text-xs">
              <span className="size-3 rounded-full" style={{ background: s.color }} />
              {s.name}
              <b className="ml-auto">{pct(s.share)}</b>
            </div>
          ))}
        </aside>
      </div>
    </article>
  );
}
export default function Report() {
  const [range, setRange] = useState(yesterday),
    [data, setData] = useState<{ days: Daily[]; recipient: string | null }>(),
    [address, setAddress] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const canSend = useCan()('settings.manage');
  const [showSend, setShowSend] = useState(false);
  const [singleAddress, setSingleAddress] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const [sendError, setSendError] = useState('');
  const locked = useRef(false);
  const period = [range.from, range.to].map((date) => date.split('-').reverse().join('.')).join(' – ');
  const url = api + '?' + new URLSearchParams(range);
  useEffect(() => {
    let live = true;
    setData(undefined);
    setShowSend(false);
    setSingleAddress('');
    setSendError('');
    setNotice('');
    setError('');
    fetch(url)
      .then(async (r) => {
        const body = await r.json();
        if (live) {
          if (r.ok) {
            setData(body);
            setAddress(body.recipient ?? '');
          } else setError(body.message ?? 'Rapor alınamadı.');
        }
      })
      .catch(() => {
        if (live) setError('Rapor alınamadı.');
      });
    return () => {
      live = false;
    };
  }, [url]);
  async function sendOnce(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const recipient = singleAddress.trim();
    if (!data?.days.length || !recipient || locked.current) return;
    locked.current = true;
    setSending(true);
    setSendError('');
    setNotice('');
    try {
      const res = await fetch(api + '/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...range, recipient, cards: [...new Set(data.days.map((d) => d.card.id))] }),
      });
      const body = await res.json();
      if (!res.ok || !body.ok) {
        setSendError(body.message || body.error || 'Gönderim doğrulanamadı.');
        return;
      }
      setNotice(period + ' · ' + recipient + ' için gönderim e-posta sunucusu tarafından kabul edildi.');
      setShowSend(false);
      setSingleAddress('');
    } catch {
      setSendError('Gönderim sonucu alınamadı. Tekrar denemeden önce alıcıyı kontrol edin.');
    } finally {
      locked.current = false;
      setSending(false);
    }
  }
  async function toggle() {
    if (!data) return;
    setBusy(true);
    setError('');
    try {
      const enabled = !data.recipient;
      const r = await fetch(api, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, recipient: address.trim() }),
      });
      if (!r.ok) throw Error();
      setData((prev) => prev && { ...prev, recipient: enabled ? address.trim() : null });
    } catch {
      setError('Gönderim ayarı değiştirilemedi. Yetkinizi kontrol edin.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <PageHeader title="Buybox Raporu" />
        </div>
        <Button variant="secondary" size="sm" disabled={sending} onClick={() => setRange(yesterday())}>
          Dün
        </Button>
        <fieldset disabled={sending}>
          <DateFilter range={range} onChange={setRange} />
        </fieldset>
        <a className={style} href="/brand/listings">
          İlanlardan seç
        </a>
        {!!data?.days.length && (
          <a className={style} href={url + '&excel=1'}>
            Excel’e aktar
          </a>
        )}
        {canSend && !!data?.days.length && (
          <Button
            size="sm"
            disabled={sending}
            aria-expanded={showSend}
            aria-controls="report-send"
            onClick={() => {
              setShowSend(!showSend);
              setNotice('');
              setSendError('');
              setSingleAddress('');
            }}
          >
            Tek seferlik e-posta gönder
          </Button>
        )}
      </div>
      {canSend && showSend && !!data?.days.length && (
        <form
          id="report-send"
          className="rounded-xl border border-slate-400/30 p-4 text-sm"
          onSubmit={sendOnce}
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="mr-auto">
              <strong>Excel raporu · {period}</strong>
              <p className="mt-1 text-xs opacity-75">
                Yalnızca bu adrese bir kez gönderilir. Günlük alıcı değişmez.
              </p>
            </div>
            <label className="flex flex-col gap-1">
              Tek seferlik alıcı
              <TextInput
                type="email"
                autoFocus
                required
                maxLength={254}
                autoComplete="off"
                placeholder="E-posta adresi"
                value={singleAddress}
                disabled={sending}
                onChange={(e) => {
                  setSingleAddress(e.target.value);
                  setSendError('');
                }}
              />
            </label>
            <Button
              variant="secondary"
              size="sm"
              type="button"
              disabled={sending}
              onClick={() => {
                setSingleAddress('');
                setShowSend(false);
              }}
            >
              Vazgeç
            </Button>
            <Button size="sm" type="submit" disabled={sending || !singleAddress.trim()}>
              {sending ? 'Gönderiliyor…' : 'Şimdi gönder'}
            </Button>
          </div>
          {sendError && (
            <p className="mt-2 text-(--color-warning)" role="alert">
              {sendError}
            </p>
          )}
        </form>
      )}
      {notice && (
        <p className="text-sm text-(--color-success)" role="status">
          {notice}
        </p>
      )}
      {data && (
        <details className="text-sm">
          <summary className="cursor-pointer">
            Günlük e-posta · 08.00 Türkiye · {data.recipient ? 'Açık' : 'Kapalı'}
          </summary>
          <p className="py-2">
            Önceki günün Excel raporu aşağıdaki alıcıya gönderilir. SMTP kurulumu ve çalışan arka plan hizmeti
            gerekir.
          </p>
          <PermissionFieldset permission="settings.manage">
            <label className="mr-3">
              Alıcı{' '}
              <TextInput
                type="email"
                placeholder="E-posta adresi"
                value={address}
                disabled={busy || !!data.recipient}
                onChange={(e) => setAddress(e.target.value)}
              />
            </label>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy || (!data.recipient && !address.trim())}
              onClick={toggle}
            >
              {data.recipient ? 'Gönderimi duraklat' : 'Günlük gönderimi başlat'}
            </Button>
          </PermissionFieldset>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p>Rapor hazırlanıyor…</p>}
      {data && !data.days.length && (
        <p>
          İlanlar’da ürünleri seçip “Rapora ekle”ye basın. Ardından istediğiniz pazaryeri kartlarını
          işaretleyin.
        </p>
      )}
      {!!data?.days.length && (
        <p className="text-xs opacity-75">
          Paylar 24 saat üzerinden tahmin edilir. Son başarılı tarama, bir sonraki gözleme kadar geçerli
          sayılır. Bugünün kalan saatleri gözlenmemiş olarak gösterilir.
        </p>
      )}
      {data?.days.map((d) => (
        <Product key={d.card.id + d.date} day={d} />
      ))}
    </section>
  );
}
