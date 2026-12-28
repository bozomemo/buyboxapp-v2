'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button, TextInput, Select, PageHeader, buttonClass } from '@/components/ui';
import {
  Icon,
  Search,
  X,
  Download,
  Copy,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Rows3,
  RotateCcw,
  Loader2,
  Package,
} from '@/components/icon';
import { ReportPicker } from './report-picker';
import { DateFilter } from '@/components/brand-date/date-filter';
import type { queryListings } from '@/app/brand/listings/query-listings';
import { readFilters } from '@/app/brand/listings/column-values';
import { LaneSortHeader } from './lane-sort-header';
import sortCss from './lane-sort.module.css';
import {
  defaults,
  storage,
  shared,
  cellText,
  exportRows,
  labels,
  isLaneColumn,
  sortSource,
  type Id,
  type Sort,
} from './columns';
import { SideTools, type Panel, opNames, type ApplyRule } from '@/components/native-table/panels';
import { Cell } from './cells';
import { TableBody, position } from '@/components/native-table/table-body';
import { useColumns } from '@/components/native-table/use-columns';
import css from '@/components/native-table/table.module.css';

type Props = Awaited<ReturnType<typeof queryListings>> & { sort: Sort | null; initialPanel: Panel };
type Patch = Record<string, string | null>;
export function NativeListings({ rows, total, range, filters, q, sort, page, limit, initialPanel }: Props) {
  const [panel, setPanel] = useState<Panel>(initialPanel);
  const [compact, setCompact] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState('');
  const [exporting, setExporting] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  function changeSort(next: Sort | null) {
    navigate({ sort: next ? [next.id, next.direction, next.basis].filter(Boolean).join('.') : null });
  }
  const columns = defaults().map((column) => {
    const id = column.id as Id;
    if (!isLaneColumn(id)) return column;
    return { ...column, sortable: false, header: <LaneSortHeader id={id} sort={sort} change={changeSort} /> };
  });
  const model = useColumns(
    columns,
    storage,
    (id) => rows.flatMap((row) => row.lanes.map((lane) => cellText(row, id as Id, lane))),
    { fill: true, leading: 40, legacy: 'brand.listings.columns.v1' },
  );
  const search = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef<URL | null>(null);
  const pages = Math.max(1, Math.ceil(total / limit));
  const rules = Object.entries(filters);
  const selectedRows = rows.filter((row) => picked.has(row.id));
  const selection = new Set(selectedRows.map((row) => row.id));
  const output = selection.size ? selectedRows : rows;
  const resetKey = JSON.stringify({ page, limit, q, filters, range, sort });
  const viewport = model.scroll;
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0;
    setPicked(new Set());
    setNotice('');
  }, [resetKey, viewport]);
  useEffect(() => {
    if (!pending) latest.current = null;
  }, [pending, resetKey]);
  useEffect(() => {
    if (search.current && document.activeElement !== search.current) search.current.value = q;
  }, [q]);
  useEffect(() => () => clearTimeout(timer.current), []);
  function navigate(data: Patch, push = false) {
    clearTimeout(timer.current);
    const url = new URL(latest.current?.href ?? window.location.href);
    const query = search.current?.value.trim();
    if (query) url.searchParams.set('q', query);
    else url.searchParams.delete('q');
    url.searchParams.delete('page');
    for (const [key, value] of Object.entries(data)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    latest.current = url;
    start(() => {
      if (push) router.push(url.pathname + url.search, { scroll: false });
      else router.replace(url.pathname + url.search, { scroll: false });
    });
  }
  const apply: ApplyRule = (id, rule) => {
    const next = latest.current
      ? readFilters(latest.current.searchParams.get('filters') ?? undefined)
      : { ...filters };
    if (rule) next[id] = rule;
    else delete next[id];
    navigate({ filters: Object.keys(next).length ? JSON.stringify(next) : null, panel: panel ?? null });
  };
  function reset() {
    if (search.current) search.current.value = '';
    navigate({ filters: null, q: null });
  }
  function changePanel(next: Panel) {
    setPanel(next);
    const url = new URL(window.location.href);
    if (next) url.searchParams.set('panel', next);
    else url.searchParams.delete('panel');
    window.history.replaceState(null, '', url.pathname + url.search);
  }
  function turn(n: number) {
    navigate({ page: n === 1 ? null : String(n) }, true);
  }
  async function exportExcel() {
    const ids = model.visible.map((c) => c.id).filter((id) => id !== 'actions' && id !== 'image');
    if (!ids.length) return setNotice('Önce aktarılacak sütunları seçin.');
    const params = new URLSearchParams({
      format: 'xlsx',
      columns: ids.join(','),
      q,
      from: range.from,
      to: range.to,
      filters: JSON.stringify(filters),
    });
    if (sort) params.set('sort', [sort.id, sort.direction, sort.basis].filter(Boolean).join('.'));
    setExporting(true);
    setNotice('');
    try {
      const response = await fetch('/api/brand/listings?' + params);
      if (!response.ok) {
        const detail = await response.json();
        return setNotice(detail.error || 'Excel dosyası hazırlanamadı.');
      }
      if (!response.headers.get('content-type')?.includes('spreadsheetml')) throw Error();
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'ilanlar-' + range.to + '.xlsx';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('Excel dosyası hazır.');
    } catch {
      setNotice('Excel dosyası hazırlanamadı. Lütfen tekrar deneyin.');
    } finally {
      setExporting(false);
    }
  }
  async function send(mode: 'copy' | 'file') {
    const content = exportRows(output, model.sorted, mode === 'copy' ? '\t' : ';');
    if (mode === 'copy') {
      try {
        await navigator.clipboard.writeText(content);
        setNotice(output.length + ' ürün kopyalandı.');
      } catch {
        setNotice('Pano kullanılamadı. CSV dosyasını indirebilirsiniz.');
      }
    } else {
      const url = URL.createObjectURL(new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'ilanlar-' + range.to + '.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(output.length + ' ürün CSV dosyasına aktarıldı.');
    }
  }
  const all = !!rows.length && selection.size === rows.length;
  const toggle = (id: string) => {
    const next = new Set(selection);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const setPage = (all: boolean) => setPicked(new Set(all ? rows.map((r) => r.id) : []));
  return (
    <main
      className={css.root}
      data-compact={compact}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && panel && !e.defaultPrevented) changePanel(null);
      }}
    >
      <PageHeader
        title="İlanlar"
        help="Her stok ürününün pazaryerlerindeki fiyatları aynı satırda yer alır. Eşleşmemiş favoriler ayrı satırlarda gösterilir. Buybox sapması, güncel fiyatın seçili dönem ortalamasından yüzde farkıdır. Sütun başlığından pazaryerini veya karşılaştırılacak değeri seçin. Vurgulu hücre sıralamayı belirler."
        action={
          <div className={css.topActions}>
            <ReportPicker rows={selectedRows} />
            <Link
              prefetch={false}
              className={buttonClass('secondary', 'sm')}
              href="/brand/listings?view=cards"
            >
              Kart ayrıntıları
            </Link>
          </div>
        }
      />
      <section aria-label="Ürün ve pazaryeri fiyatları" className={css.surface}>
        <div className={css.toolbar}>
          <div className={css.tools}>
            <form
              className={css.search}
              onSubmit={(e) => {
                e.preventDefault();
                navigate({});
              }}
            >
              <TextInput
                ref={search}
                name="q"
                aria-label="Ürün adı veya barkod"
                defaultValue={q}
                className="w-full"
                type="search"
                placeholder="Ürün adı veya barkod"
                icon={Search}
                onChange={() => {
                  clearTimeout(timer.current);
                  timer.current = setTimeout(() => navigate({}), 400);
                }}
              />
            </form>
            <DateFilter range={range} onChange={(r) => navigate({ from: r.from, to: r.to, days: null })} />
            {pending && (
              <span role="status" aria-label="İlanlar güncelleniyor">
                <Icon icon={Loader2} className="animate-spin" />
              </span>
            )}
            <div className={css.toolsEnd}>
              {selection.size > 0 && (
                <Button size="sm" variant="ghost" icon={X} onClick={() => setPicked(new Set())}>
                  {selection.size} seçili
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                icon={Rows3}
                aria-label="Sık görünüm"
                aria-pressed={compact}
                title="Satır sıklığını değiştir"
                onClick={() => setCompact(!compact)}
              />
              <Button
                size="sm"
                variant="ghost"
                icon={Copy}
                aria-label={selection.size ? 'Seçilenleri kopyala' : 'Sayfayı kopyala'}
                disabled={!output.length || pending}
                title="Görünür sütunları kopyala"
                onClick={() => send('copy')}
              />
              <Button
                variant="secondary"
                size="sm"
                icon={Download}
                disabled={!output.length || pending}
                title="Görünür sütunları CSV olarak indir"
                onClick={() => send('file')}
              >
                {selection.size ? 'Seçilenleri indir' : 'Sayfayı indir'}
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!total || pending || exporting}
                title="Görünür sütunları tüm filtrelenmiş sayfalardan tek Excel dosyasına aktar"
                onClick={exportExcel}
              >
                {exporting ? 'Hazırlanıyor…' : 'Tümünü Excel’e aktar'}
              </Button>
            </div>
          </div>
          {(q || rules.length > 0) && (
            <div className={css.chips}>
              {q && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (search.current) search.current.value = '';
                    navigate({ q: null });
                  }}
                >
                  Arama · {q}
                  <Icon icon={X} />
                </Button>
              )}
              {rules.map(([id, rule]) => (
                <Button key={id} variant="ghost" size="sm" onClick={() => apply(id as Id)}>
                  {labels[id as Id]} · {opNames[rule.type]} “{rule.filter}”<Icon icon={X} />
                </Button>
              ))}
              <Button variant="ghost" size="sm" icon={RotateCcw} onClick={reset}>
                Temizle
              </Button>
            </div>
          )}
        </div>
        <div className={css.frame} ref={model.frame} aria-busy={pending}>
          <TableBody
            name="İlanlar"
            model={model}
            filters={filters}
            apply={apply}
            sort={sort}
            className={sortCss.table}
            changeSort={(next) => changeSort(next ? { id: next.id as Id, direction: next.direction } : null)}
            selection={
              <input
                type="checkbox"
                aria-label="Bu sayfadaki ürünleri seç"
                checked={all}
                disabled={!rows.length}
                ref={(el) => {
                  if (el) el.indeterminate = !all && selection.size > 0;
                }}
                onChange={(e) => setPage(e.target.checked)}
              />
            }
            empty={
              !rows.length && (
                <>
                  <Icon icon={Package} size={20} />
                  <strong>
                    {q || rules.length ? 'Aramanıza uygun ürün bulunamadı.' : 'Bu sayfada ürün yok.'}
                  </strong>
                  {(q || rules.length > 0) && (
                    <Button size="sm" variant="secondary" onClick={reset}>
                      Filtreleri temizle
                    </Button>
                  )}
                  {page > 1 && (
                    <Button variant="ghost" size="sm" onClick={() => turn(1)}>
                      İlk sayfaya dön
                    </Button>
                  )}
                </>
              )
            }
          >
            {rows.map((row) => {
              const source = sort && isLaneColumn(sort.id) ? sortSource(row, sort)?.lane : undefined;
              return (
                <tbody key={row.id} data-product={row.id} data-selected={selection.has(row.id)}>
                  {row.lanes.map((lane, i) => (
                    <tr key={lane.id}>
                      {i === 0 && (
                        <td rowSpan={row.lanes.length} className={css.check}>
                          <input
                            type="checkbox"
                            aria-label={row.name + ' seç'}
                            checked={selection.has(row.id)}
                            onChange={() => toggle(row.id)}
                          />
                        </td>
                      )}
                      {model.visible.map((c) =>
                        i && shared(c.id as Id) ? null : (
                          <td
                            key={c.id}
                            data-id={c.id}
                            data-sort-source={sort?.id === c.id && source === lane ? true : undefined}
                            data-pin={c.pin}
                            style={position(c)}
                            rowSpan={shared(c.id as Id) ? row.lanes.length : 1}
                          >
                            {sort?.id === c.id && source === lane && (
                              <span className="sr-only">Sıralamayı belirleyen değer, {lane.market} </span>
                            )}
                            <Cell id={c.id as Id} row={row} lane={lane} />
                          </td>
                        ),
                      )}
                    </tr>
                  ))}
                </tbody>
              );
            })}
          </TableBody>
          <SideTools
            panel={panel}
            change={changePanel}
            model={model}
            filters={filters}
            apply={apply}

            clear={() => navigate({ filters: null })}
          />
        </div>
        <footer className={css.footer} ref={model.footer}>
          <span aria-live="polite">
            {rows.length ? (
              <>
                <strong>
                  {(page - 1) * limit + 1}–{(page - 1) * limit + rows.length}
                </strong>{' '}
                /{' '}
              </>
            ) : null}
            {total} ürün
          </span>
          {notice && (
            <span className={css.notice} role="status">
              {notice}
            </span>
          )}
          <div>
            <Select
              aria-label="Sayfa boyutu"
              options={[15, 30, 50, 100].map((n) => ({ value: String(n), label: n + ' satır' }))}
              value={String(limit)}
              onChange={(e) => navigate({ size: e.target.value })}
            />
            <Button
              variant="ghost"
              size="sm"
              icon={ChevronsLeft}
              aria-label="İlk sayfa"
              disabled={page <= 1 || pending}
              onClick={() => turn(1)}
            />
            <Button
              variant="ghost"
              size="sm"
              icon={ChevronLeft}
              aria-label="Önceki sayfa"
              disabled={page <= 1 || pending}
              onClick={() => turn(page - 1)}
            />
            <strong>
              Sayfa {page} / {pages}
            </strong>
            <Button
              variant="ghost"
              size="sm"
              icon={ChevronRight}
              aria-label="Sonraki sayfa"
              disabled={page >= pages || pending}
              onClick={() => turn(page + 1)}
            />
            <Button
              variant="ghost"
              size="sm"
              icon={ChevronsRight}
              aria-label="Son sayfa"
              disabled={page >= pages || pending}
              onClick={() => turn(pages)}
            />
          </div>
        </footer>
      </section>
    </main>
  );
}
