'use client';
import { PermissionFieldset } from '@/lib/permissions';

import { NativeTable } from '@/components/native-table/native-table';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Ago, Button, buttonClass, ConfirmButton, TONE_BOX, TONE_TEXT } from '@/components/ui';
import { formatNumber } from '@/lib/format';
import { formatIdentityAddress } from '@/lib/identity-address';

interface IdentityListing {
  listingRef: string | null;
  itemRef: string | null;
  barcode: string | null;
  offeredStock: number | null;
}

interface Identity {
  officialName: string | null;
  taxNumber: string | null;
  taxOffice: string | null;
  registeredEmailAddress: string | null;
  address: string | null;
  cityName: string | null;
  countryName: string | null;
  listings: IdentityListing[];
  sourceUrl: string;
  resolvedAt: number;
}

interface IdentityResponse {
  seller: {
    marketplaceCode: string;
    sellerRef: string;
    sellerName: string;
    taxNumber: string | null;
  };
  identity: Identity | null;
  taxNumberDisagrees: boolean;
}

export interface SellerIdentityPanelProps {
  readonly mersis?:string|null;
  readonly onProfileSaved?:()=>void;
  readonly marketplaceCode: string;
  readonly sellerRef: string;
  readonly sellerName: string;
  readonly canResolve?: boolean;
  readonly onClose: () => void;
}

/** How long to keep asking after a resolution was queued, and how often. */
const POLL_INTERVAL_MS = 3_000;
const POLL_TIMEOUT_MS = 120_000;

/**
 * The fields, in the order a person writing a notice needs them: who the firm is, then how to
 * reach it formally, then where it is. `null` renders as an em dash and never as a blank — an
 * empty cell reads as "we did not ask", and here we did.
 */
const FIELDS: readonly (readonly [keyof Identity, string, string])[] = [
  ['officialName', 'Ticari unvan', 'Pazaryerinin bildirdiği tescilli firma adı'],
  ['taxNumber', 'Vergi / TC no', 'Yetkili satıcı listesinin eşleştiği anahtar'],
  ['taxOffice', 'Vergi dairesi', ''],
  ['registeredEmailAddress', 'KEP adresi', 'Resmî tebligatın yasal olarak gönderildiği adres'],
  ['address', 'Adres', ''],
  ['cityName', 'Şehir', ''],
  ['countryName', 'Ülke', ''],
];

/**
 * Satıcı kimliği paneli (doc 06 §12.4 Faz 7, guide §29).
 *
 * Bir satıcının arkasındaki firmayı **istek üzerine** çözer. Toplu değil, tek tek: her çözüm
 * pazaryerine gerçek bir sayfa isteğidir ve ihtar yazılacak satıcı sayısı bir insanın
 * yazabileceği kadardır.
 *
 * Çözüm bir işe kuyruğa alınır ve panel sonucu bekler — çözüm sırasında pazaryerine dört ürün
 * sayfasına kadar istek gidebilir ve bu bir HTTP isteğinin içinde tutulacak bir süre değildir.
 */
export function SellerIdentityPanel({
  marketplaceCode,
  sellerRef,
  sellerName,
  mersis,onProfileSaved,
  canResolve = true,
  onClose,
}: SellerIdentityPanelProps) {
  const [data, setData] = useState<IdentityResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const deadlineRef = useRef<number>(0);
  const startedAtRef = useRef<number>(0);

  const query = `marketplaceCode=${encodeURIComponent(marketplaceCode)}&sellerRef=${encodeURIComponent(sellerRef)}`;

  const load = useCallback(async (): Promise<IdentityResponse | null> => {
    try {
      const res = await fetch(`/api/competitors/sellers/identity?${query}`);
      if (!res.ok) throw new Error('Kimlik okunamadı.');
      const body = (await res.json()) as IdentityResponse;
      setData(body);
      return body;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  // Polls only while a resolution this panel queued is outstanding, and stops the moment the
  // stored row is newer than the request — or when the deadline passes, so a worker that is not
  // running produces a message rather than a spinner that never ends.
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      void (async () => {
        const body = await load();
        const resolvedAt = body?.identity?.resolvedAt ?? 0;
        if (resolvedAt >= startedAtRef.current) {
          setPending(false);
        } else if (Date.now() > deadlineRef.current) {
          setPending(false);
          setError(
            'Çözüm tamamlanmadı. İşçi süreci çalışmıyor olabilir — İşler ekranından son çalıştırmalara bakın.',
          );
        }
      })();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [pending, load]);

  const resolve = async () => {
    setError(null);
    startedAtRef.current = Date.now();
    deadlineRef.current = Date.now() + POLL_TIMEOUT_MS;
    try {
      const res = await fetch('/api/competitors/sellers/identity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marketplaceCode, sellerRef }),
      });
      if (!res.ok) throw new Error('Çözüm kuyruğa alınamadı.');
      setPending(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  async function importProfile(file:File){
    setError(null);
    try {
      if(file.size>12000000)throw Error('Profil dosyası 12 MB sınırını aşıyor.');
      const doc=new DOMParser().parseFromString(await file.text(),'text/html');
      const leaves=Array.from(doc.body.querySelectorAll('*')).filter(e=>!e.childElementCount && !['SCRIPT','STYLE'].includes(e.tagName)).map(e=>e.textContent?.trim()??'').filter(Boolean);
      const start=leaves.indexOf('Satıcı Bilgileri');
      const fields=start>=0?leaves.slice(start+1,start+22):[];
      const value=(key:string)=>{const index=fields.indexOf(key);return index<0?null:fields[index+1]};
      const logo=doc.querySelector('img[alt="group-circle"]')?.getAttribute('src');
      const source=doc.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? doc.querySelector('meta[property="og:url"]')?.getAttribute('content');
      const res=await fetch('/api/brand-reports/sellers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        action:'importProfile',ref:sellerRef,name:doc.querySelector('h1')?.textContent?.trim(),source,logo,
        officialName:value('Ticaret Ünvanı'),taxNumber:value('VKN'),mersis:value('Mersis No'),address:value('Merkez Adresi')
      })});
      if(!res.ok)throw Error((await res.json()).error??'Profil kaydedilemedi.');
      await load();onProfileSaved?.();
    }catch(e){setError(e instanceof Error?e.message:'Profil okunamadı.');}
  }
  const forget = async () => {
    setError(null);
    try {
      const res = await fetch(`/api/competitors/sellers/identity?${query}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Kimlik silinemedi.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const identity = data?.identity ?? null;

  return (
    <div className="rounded-xl border border-(--color-border) bg-(--color-surface) p-4 shadow-(--shadow-card)">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{sellerName || sellerRef} — satıcı kimliği</h2>
          {mersis && data?.identity && <div>MERSİS No · {mersis}</div>}
          {marketplaceCode==='hepsiburada' && <PermissionFieldset permission="catalogue.manage"><label className="text-xs">Açık satıcı profilini HTML’den al
            <input aria-label="Hepsiburada profil dosyası" type="file" accept=".html,.htm" onChange={e=>{const file=e.target.files?.[0];if(file)void importProfile(file);e.target.value='';}}/>
          </label></PermissionFieldset>}
          <p className="mt-1 max-w-2xl text-sm text-(--color-muted)">
            Firmanın pazaryerinde bildirdiği tescil bilgileri. Bir ihtar yazacaksanız gereken alanlar
            bunlardır. Bu bilgi satıcının kendi sayfasından okunur; fiyat ve buybox bilgisi buradan alınmaz.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" type="button" onClick={() => void resolve()} disabled={pending || !canResolve} title={!canResolve ? 'Güncel teklif doğrulanınca kimlik sorgulanabilir' : undefined}>
            {pending ? 'Çözülüyor…' : identity ? 'Yeniden çöz' : 'Kimliği çöz'}
          </Button>
          {identity && (
            // Deleting a resolved identity is the risky direction of this control (§3.6): it
            // throws away a real page read, and re-reading it costs another request to the
            // marketplace. The confirm names the firm being forgotten, not a generic "emin
            // misiniz?".
            <ConfirmButton
              requireConfirm
              confirmTone="danger"
              confirmMessage={`${sellerName || sellerRef} için okunan kimlik silinsin mi? Yeniden çözmek pazaryerine yeni bir istek gerektirir.`}
              onConfirmed={() => void forget()}
              className={buttonClass('secondary', 'sm')}
            >
              Kimliği unut
            </ConfirmButton>
          )}
          <Button variant="ghost" size="sm" type="button" onClick={onClose}>
            Kapat
          </Button>
        </div>
      </div>

      {error && (
        <div className={`mt-3 rounded-lg border p-2 text-sm ${TONE_BOX.danger} ${TONE_TEXT.danger}`}>
          {error}
          {/* The panel's own primary load (reading the stored identity) can fail same as any
              screen's (§3.2) — a retry here re-runs that GET, distinct from "Kimliği çöz", which
              queues a new marketplace resolution. */}
          {!data && (
            <Button variant="secondary" size="sm" type="button" onClick={() => void load()} className="mt-2">
              Tekrar dene
            </Button>
          )}
        </div>
      )}

      {data?.taxNumberDisagrees && (
        <div className="mt-3 rounded-lg border border-(--color-warning-border) bg-(--color-warning-bg) p-2 text-sm">
          Satıcı kaydındaki vergi numarası (<strong>{data.seller.taxNumber}</strong>) pazaryerinin
          bildirdiğinden (<strong>{identity?.taxNumber}</strong>) farklı. Kayıttaki numara elle girilmiştir ve{' '}
          <em>değiştirilmedi</em> — yetkili satıcı listesi onunla eşleşir, ve hangi numaranın doğru olduğuna
          yazılım karar veremez.
        </div>
      )}

      {!identity && !pending && (
        <p className="mt-3 text-sm text-(--color-muted)">
          Bu satıcı için henüz kimlik çözülmedi. Çözüm, satıcının görüldüğü bir ürün sayfasını o satıcı adına
          okur — satıcı o üründen ayrılmışsa sayfa başka bir firmayı anlatır ve hiçbir şey kaydedilmez.
        </p>
      )}

      {identity && (
        <>
          <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {FIELDS.map(([key, label, hint]) => {
              const raw = identity[key];
              // Display only (review 2026-11-25): the address arrives as labelled fields run together.
              const value = key === 'address' && typeof raw === 'string' ? formatIdentityAddress(raw) : raw;
              return (
                <div key={key}>
                  <dt className="text-xs text-(--color-muted)" title={hint}>
                    {label}
                  </dt>
                  <dd className="text-sm" title={key === 'address' && typeof raw === 'string' ? raw : undefined}>
                    {typeof value === 'string' && value !== '' ? value : '—'}
                  </dd>
                </div>
              );
            })}
          </dl>

          {identity.listings.length > 0 && (
            <div className="mt-4">
              <h3 className="text-sm font-medium">Bu sayfadaki listelemesi</h3>
              <NativeTable gridId="seller-identity-panel-1">
                <thead className="text-left text-xs text-(--color-muted)">
                  <tr>
                    <th className="px-2 py-1">Barkod</th>
                    <th className="px-2 py-1">Varyant</th>
                    <th className="px-2 py-1">Stok</th>
                  </tr>
                </thead>
                <tbody>
                  {identity.listings.map((l, index) => (
                    <tr
                      key={l.listingRef ?? `${l.itemRef ?? 'x'}-${index}`}
                      className="border-t border-(--color-border)"
                    >
                      <td className="px-2 py-1 tabular-nums">{l.barcode ?? '—'}</td>
                      <td className="px-2 py-1 tabular-nums">{l.itemRef ?? '—'}</td>
                      <td className="px-2 py-1 tabular-nums">
                        {l.offeredStock === null ? '—' : formatNumber(l.offeredStock)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </NativeTable>
            </div>
          )}

          <p className="mt-3 text-xs text-(--color-muted)">
            <Ago at={identity.resolvedAt} /> okundu ·{' '}
            <a className="underline" href={identity.sourceUrl} target="_blank" rel="noopener noreferrer">
              okunduğu sayfa
            </a>
            . Kimlik bilgisi bir zaman serisi değildir: her çözüm bir öncekinin yerine geçer.
          </p>
        </>
      )}
    </div>
  );
}
