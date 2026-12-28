'use client';
import { useEffect, useRef, useState } from 'react';
import { Button, Field, Select, PageHeader, Section, TextInput } from '@/components/ui';
import { FileInput } from '@/components/file-input';
import { downloadCsv } from '@/lib/csv';
import { foldSearch } from '@/lib/search';
import {
  addOffers,
  candidates,
  type Candidate,
  type Product,
  type ResearchResponse,
} from '@/lib/seller-research';

function memory() {
  return {
    stores: new Map<string, Candidate>(),
    excluded: new Set<string>(),
    products: new Map<string, Product>(),
    read: new Set<string>(),
  };
}
export function ResearchClient() {
  const [category, choose] = useState('both'),
    [start, setStart] = useState('1'),
    [finish, setFinish] = useState('1');
  const [search, setSearch] = useState(''),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [rows, setRows] = useState<Candidate[]>([]),
    [count, setCount] = useState(0);
  const cache = useRef(memory()),
    abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  function refresh() {
    setRows(candidates(cache.current.stores));
    setCount(cache.current.read.size);
  }
  async function scan(files?: File[]) {
    if (abort.current) return;
    const from = Number(start),
      to = Number(finish);
    if (!files && (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > 10000)) {
      setError('Geçerli bir sayfa aralığı seçin.');
      return;
    }
    const ac = new AbortController();
    abort.current = ac;
    setBusy(true);
    setStatus('Hazırlanıyor…');
    setError('');
    const data = cache.current;
    let reads = 0,
      missed = 0;
    async function request(body: Record<string, unknown>): Promise<ResearchResponse> {
      if (!files && reads++) await new Promise((r) => setTimeout(r, 1400));
      ac.signal.throwIfAborted();
      const res = await fetch('/api/brand-reports/seller-research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ac.signal,
        body: JSON.stringify(body),
      });
      const result: ResearchResponse = await res.json();
      if (!res.ok) throw Error(result.error || 'İşlem tamamlanamadı.');
      return result;
    }
    function collect(product: Product, result: ResearchResponse) {
      if (result.end) {
        missed++;
        return;
      }
      addOffers(data.stores, data.excluded, product, result.offers ?? []);
      data.read.add(product.ref);
      refresh();
    }
    try {
      const areas = category === 'both' ? ['cat', 'dog'] : [category];
      if (files) {
        const lists: File[] = [],
          details: File[] = [];
        for (const f of files) {
          if (f.size > 8 * 1024 * 1024) throw Error('En fazla 8 MB boyutunda HTML dosyaları seçin.');
          if ((await f.text()).includes('__single-search-result__PROPS')) lists.push(f);
          else details.push(f);
        }
        for (const f of lists) {
          const html = await f.text();
          let accepted = false;
          for (const area of areas) {
            try {
              const r = await request({ action: 'list', category: area, page: 1, html });
              for (const item of r.products ?? []) data.products.set(item.ref, item);
              accepted = true;
            } catch (e) {
              if (ac.signal.aborted) throw e;
            }
          }
          if (!accepted) throw Error('Kategori dosyası seçili mama gruplarıyla eşleşmedi.');
        }
        for (const f of details) {
          const result = await request({ action: 'product', html: await f.text() });
          const product = data.products.get(result.product ?? '');
          if (product) collect(product, result);
          else missed++;
        }
        setStatus(data.products.size + ' ürün kartı okundu · ' + missed + ' dosya eşleşmedi');
      } else {
        for (const area of areas) {
          for (let n = from; n <= to; n++) {
            const label = area === 'cat' ? 'Kedi maması' : 'Köpek maması';
            setStatus(label + ' · Sayfa ' + n);
            const result = await request({ action: 'list', category: area, page: n });
            if (result.end) break;
            let index = 0;
            for (const product of result.products ?? []) {
              index++;
              if (data.read.has(product.ref)) continue;
              data.products.set(product.ref, product);
              setStatus(label + ' · Sayfa ' + n + ' · Ürün ' + index + ' / ' + result.products!.length);
              collect(
                product,
                await request({ action: 'product', product: product.ref, path: product.path }),
              );
            }
          }
        }
        for (const seller of candidates(data.stores)) {
          if (seller.official) continue;
          setStatus('Cari bilgisi kontrol ediliyor · ' + seller.name);
          for (const product of [...seller.products.values()].slice(0, 3)) {
            const r = await request({
              action: 'product',
              product: product.ref,
              path: product.path,
              merchant: seller.ref,
            });
            addOffers(data.stores, data.excluded, product, r.offers ?? []);
            refresh();
            if (data.excluded.has(seller.ref) || seller.official) break;
          }
        }
        setStatus(
          'Seçilen sayfa aralığı tamamlandı.' + (missed ? ' Ulaşılamayan ürün sayısı ' + missed : ''),
        );
      }
    } catch (e) {
      setStatus(ac.signal.aborted ? 'Durduruldu.' : '');
      if (!ac.signal.aborted) setError(e instanceof Error ? e.message : 'Araştırma tamamlanamadı.');
    } finally {
      abort.current = null;
      setBusy(false);
      refresh();
    }
  }
  const shown = rows.filter((s) =>
    foldSearch([s.ref, s.name, s.official, ...s.brands].join(' ')).includes(foldSearch(search)),
  );
  return (
    <div className="space-y-4">
      <PageHeader
        title="Satıcı Araştırması"
        breadcrumb={[{ label: 'Marka Denetimi' }, { label: 'Satıcı Araştırması' }]}
        help="Trendyol’da en az iki farklı mama markasında görülen mağazalar. Mevcut satıcılar mağaza kodu, VKN veya unvanla dışarıda bırakılır. Cari bilgisi eksik adaylar ayrıca kontrol edilmelidir. Sonuçlar sekmeyi kapatana veya yenileyene kadar birikir."
      />
      <Section id="research" title="Trendyol kategorileri" card>
        <div className="flex flex-wrap gap-3 items-end">
          <Field label="Kategori">
            <Select
              disabled={busy}
              value={category}
              onChange={(e) => choose(e.target.value)}
              options={[
                { value: 'both', label: 'Kedi ve köpek maması' },
                { value: 'cat', label: 'Kedi maması' },
                { value: 'dog', label: 'Köpek maması' },
              ]}
            />
          </Field>
          <div className="w-28">
            <Field label="İlk sayfa">
              <TextInput
                type="number"
                min={1}
                disabled={busy}
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </Field>
          </div>
          <div className="w-28">
            <Field label="Son sayfa">
              <TextInput
                type="number"
                min={1}
                disabled={busy}
                value={finish}
                onChange={(e) => setFinish(e.target.value)}
              />
            </Field>
          </div>
          {busy ? (
            <Button onClick={() => abort.current?.abort()}>Durdur</Button>
          ) : (
            <Button onClick={() => void scan()}>Araştır</Button>
          )}
          <FileInput
            buttonLabel="Kategori ve ürün HTML’lerini yükle"
            multiple
            disabled={busy}
            accept=".htm,.html"
            onChange={(e) => {
              const batch = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = '';
              if (batch.length) void scan(batch);
            }}
          />
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              cache.current = memory();
              setStatus('');
              setError('');
              setSearch('');
              refresh();
            }}
          >
            Temizle
          </Button>
        </div>
        <p role="status" className="mt-3 text-sm text-(--color-muted)">
          {count} ürün incelendi · {rows.length} aday · {rows.filter((s) => s.official).length} cari
          doğrulandı {status ? ' · ' + status : ''}
        </p>
        {error && (
          <p role="alert" className="mt-2 text-sm text-(--color-danger)">
            {error}
          </p>
        )}
      </Section>
      <div className="flex flex-wrap gap-3 justify-between">
        <div className="min-w-60">
          <TextInput
            aria-label="Aday satıcı ara"
            placeholder="Satıcı, cari veya marka ara"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button
          variant="secondary"
          disabled={!shown.length}
          onClick={() =>
            downloadCsv(
              'satici-arastirmasi.csv',
              shown.map((s) => ({
                Satıcı: s.name,
                'Mağaza kodu': s.ref,
                'Cari adı': s.official ?? 'Doğrulanamadı',
                Markalar: [...s.brands].join(', '),
                Ürün: s.products.size,
              })),
            )
          }
        >
          Excel’e aktar
        </Button>
      </div>
      <div className="rounded-xl border border-(--color-border) overflow-auto max-h-[62vh]">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-(--color-surface)">
            <tr>
              {['Satıcı', 'Cari adı', 'Markalar', 'Ürün'].map((x) => (
                <th className="p-3" key={x}>
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.ref} className="border-t border-(--color-border)">
                <td className="p-3">
                  <a
                    className="underline"
                    target="_blank"
                    rel="noreferrer"
                    href={
                      'https://www.trendyol.com' + [...s.products.values()][0]!.path + '?merchantId=' + s.ref
                    }
                  >
                    {s.name}
                  </a>
                  <small className="block text-(--color-muted)">{s.ref}</small>
                </td>
                <td className="p-3">{s.official ?? 'Doğrulanamadı'}</td>
                <td className="p-3">{[...s.brands].join(', ')}</td>
                <td className="p-3">{s.products.size}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && (
          <p className="p-5 text-center text-sm text-(--color-muted)">
            {busy
              ? 'Adaylar aranıyor…'
              : count
                ? 'Bu seçimde uygun aday bulunamadı.'
                : 'Henüz ürün incelenmedi.'}
          </p>
        )}
      </div>
    </div>
  );
}
