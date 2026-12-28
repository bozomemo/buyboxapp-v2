'use client';

import {
  Children,
  Fragment,
  isValidElement,
  useEffect,
  useState,
  type ReactNode,
  type ReactElement,
  type HTMLAttributes,
} from 'react';
import type { ColumnPrefs, PagedRows } from '@/components/table';
import { Button } from '@/components/ui';
import { Copy, Download, Rows3, X, Icon } from '@/components/icon';
import { type Column, type Sort, type Kind } from './model';
import { compareFilter, textMatches, type Filters } from './filters';
import { TableBody, position } from './table-body';
import { SideTools, opNames, type Panel } from './panels';
import { useColumns } from './use-columns';
import css from './table.module.css';

type Props = HTMLAttributes<HTMLTableCellElement> & {
  colSpan?: number;
  prefs?: ColumnPrefs<string>;
  at?: number;
  label?: string;
  value?: string | number;
  'data-kind'?: Kind;
  'data-value'?: string | number;
  'data-sort-value'?: string | number;
  'data-hidden'?: boolean;
  'data-column'?: string;
};
type Element = ReactElement<Props>;
function elements(nodes: ReactNode): Element[] {
  const result: Element[] = [];
  Children.forEach(nodes, (node) => {
    if (!isValidElement<Props>(node)) return;
    if (node.type === Fragment) result.push(...elements(node.props.children));
    else result.push(node);
  });
  return result;
}
function text(nodes: ReactNode): string {
  return Children.toArray(nodes)
    .map((node) => {
      if (!isValidElement<Props>(node)) return String(node);
      const p = node.props;
      if (p['aria-hidden'] || (p.label && 'text' in p)) return '';
      if (p.at != null) return new Date(p.at).toLocaleString('tr-TR');
      if (node.type === 'input') return '';
      return text(p.children) || p['aria-label'] || p.label || p.title || '';
    })
    .filter(Boolean)
    .join(' ')
    .trim();
}
const collator = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
function compare(a: string | number, b: string | number) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}
function cellValue(cell?: Element) {
  if (!cell) return '';
  if (cell.props['data-value'] != null) return cell.props['data-value'];
  const inner = elements(cell.props.children);
  if (inner.length === 1 && typeof inner[0]?.props.at === 'number') return inner[0].props.at;
  return text(cell.props.children);
}
type Row = { key: string; row: Element; cells: Element[]; full: boolean };
type Block = { key: string; rows: Row[] };
function getBlocks(sections: Element[], grouped: boolean) {
  const blocks: Block[] = [];
  for (const [s, section] of sections.entries()) {
    const key = String(section.key ?? s);
    const rows = elements(section.props.children).map((row, index) => {
      const source = elements(row.props.children);
      const full = source.length === 1 && source[0]?.props.colSpan != null;
      // Keep following cells aligned even if a range is moved, split or hidden.
      const cells = full ? source : source.flatMap((c) => Array<Element>(c.props.colSpan ?? 1).fill(c));
      return { key: String(row.key ?? index), row, cells, full };
    });
    if (grouped) {
      blocks.push({ key, rows });
      continue;
    }
    // A disclosure belongs to its preceding record when users order or filter the table.
    let previous: Block | undefined;
    for (const row of rows) {
      if (row.full && previous) {
        previous.rows.push(row);
        continue;
      }
      previous = { key: JSON.stringify([key, row.key]), rows: [row] };
      blocks.push(previous);
    }
  }
  return blocks;
}
type Options = {
  gridId: string;
  name?: string;
  'aria-label'?: string;
  children: ReactNode;
  external?: boolean;
  grouped?: boolean;
  fill?: boolean;
  pagination?: PagedRows<unknown>;
  className?: string;
  style?: React.CSSProperties;
  legacyKey?: string;
  sorting?: { sort: Sort | null; change: (sort: Sort | null) => void };
  pageSelection?: (keys: string[]) => ReactNode;
};
export function NativeTable({
  gridId,
  name,
  'aria-label': ariaLabel,
  children,
  external,
  grouped,
  fill,
  pagination,
  className,
  legacyKey,
  pageSelection,
  sorting,
}: Options) {
  const [panel, setPanel] = useState<Panel>(null),
    [filters, setFilters] = useState<Filters>({}),
    [localSort, setLocalSort] = useState<Sort | null>(null);
  const sort = sorting ? sorting.sort : localSort;
  const setSort = sorting?.change ?? setLocalSort;
  const [compact, setCompact] = useState(false),
    [notice, setNotice] = useState('');
  const parts = elements(children);
  const head = parts.find((p) => p.type === 'thead');
  const headers = elements(elements(head?.props.children)[0]?.props.children);
  const first = headers[0];
  const hasCheck =
    !!pageSelection ||
    first?.props['aria-label'] === 'Seçim' ||
    (!!first && elements(first.props.children).some((n) => n.type === 'input'));
  const leading = hasCheck ? 44 : 0;
  const managed = headers.find((h) => h.props.prefs)?.props.prefs;
  const positions = new Map<string, number>();
  const local = !external && !grouped;
  const declared: Column[] = headers.slice(hasCheck ? 1 : 0).map((h, i) => {
    const p = h.props;
    const title = text(p.children);
    const label = p['aria-label'] || title || p.title || 'İşlemler';
    const key = p['data-column'] ?? p.id ?? String(h.key ?? label);
    const id = positions.has(key) ? key + '-' + i : key;
    positions.set(id, i + (hasCheck ? 1 : 0));
    const action =
      !title || /^(işlem|eylem|seçim|aksiyon|düzenle|eylemler)/.test(label.toLocaleLowerCase('tr'));
    const hint = p.prefs && p.id ? p.prefs.widthOf(p.id) : Number(p.style?.width);
    const controls = elements(p.children);
    const help = controls.find((node) => node.props.label && 'text' in node.props);
    const interactive = controls.some((node) => node !== help);
    const kind = !local || action ? 'none' : (p['data-kind'] ?? 'text');
    // Reserve space for the actual buttons, plus the longest word of the header.
    const longest = Math.max(...label.split(/\s+/).map((w) => w.length));
    const chrome = 40 + (kind !== 'none' ? 24 : 0) + (help ? 22 : 0);
    const minWidth = Math.min(252, Math.ceil(longest * 7.5) + chrome);
    const def = p.prefs?.definitions?.find((d) => d.id === p.id);
    const resized = !!def && hint && hint !== def.defaultWidth;
    const width =
      resized || (action && hint) ? hint : Math.max(hint || (action ? 144 : i === 0 ? 222 : 130), minWidth);
    return {
      id,
      label,
      width,
      visible: !p['data-hidden'],
      pin: p.className?.includes('sticky') ? (p.className.includes('right-0') ? 'right' : 'left') : null,
      kind,
      exportable: !action && p['data-kind'] !== 'none',
      hint: p.title,
      sortable: !interactive,
      header: interactive ? p.children : undefined,
      help: interactive ? undefined : help,
    };
  });
  // Columns hidden with the existing toolbar stay available in the side panel.
  const initial = managed?.definitions
    ? [
        ...managed.order.flatMap((id) => {
          const def = managed.definitions?.find((d) => d.id === id);
          const column = declared.find((c) => c.id === id);
          if (column) return [column];
          if (!def) return [];
          return [
            {
              id,
              label: def.label,
              width: managed.widthOf(id) ?? def.defaultWidth ?? 150,
              visible: false,
              pin: null,
              kind: 'none' as const,
            },
          ];
        }),
        ...declared.filter((c) => !managed.order.includes(c.id)),
      ]
    : declared;
  const blocks = getBlocks(
    parts.filter((p) => p.type === 'tbody'),
    !!grouped,
  );
  function cellFor(block: Block, id: string) {
    const index = positions.get(id);
    return index == null ? undefined : block.rows[0]?.cells[index];
  }
  const model = useColumns(
    initial,
    'native.table.' + gridId,
    (id) => blocks.map((b) => text(cellFor(b, id)?.props.children)),
    {
      fill,
      fitPage: !fill && (!!external || !!pagination),
      leading,
      legacy: legacyKey ?? 'brand.audit.columns.' + gridId,
      managed: managed?.definitions ? managed.order : undefined,
      onSave: (next, reset) => {
        if (reset) managed?.resetToDefault();
        else managed?.applyLayout?.(next);
      },
    },
  );
  const active = Object.entries(filters).filter(([id]) => positions.has(id));
  const result = active.length
    ? blocks.filter((b) =>
        active.every(([id, rule]) => {
          const cell = cellFor(b, id);
          const kind = initial.find((c) => c.id === id)?.kind;
          if (kind === 'number' || kind === 'date') {
            const value = cellValue(cell);
            return value !== '' && compareFilter(Number(value), rule, kind);
          }
          return textMatches([String(cell?.props['data-value'] ?? text(cell?.props.children))], rule);
        }),
      )
    : blocks;
  if (sort && positions.has(sort.id)) {
    const cache = new Map<Block, string | number>();
    for (const block of result) {
      const cell = cellFor(block, sort.id);
      cache.set(block, cell?.props['data-sort-value'] ?? cellValue(cell));
    }
    result.sort((a, b) => {
      const x = cache.get(a) ?? '',
        y = cache.get(b) ?? '';
      if (x === '' || y === '') return Number(x === '') - Number(y === '');
      return compare(x, y) * (sort.direction === 'asc' ? 1 : -1);
    });
  }
  const setCount = pagination?.setResultCount;
  const count = active.length ? result.length : null;
  useEffect(() => {
    setCount?.(count);
  }, [count, setCount]);
  useEffect(() => () => setCount?.(null), [setCount]);
  const start = pagination ? pagination.page * pagination.pageSize : 0;
  const page = pagination ? result.slice(start, start + pagination.pageSize) : result;
  const scroll = model.scroll;
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [pagination?.page, filters, sort, scroll]);
  function apply(id: string, rule: Filters[string] | undefined) {
    const next = { ...filters };
    if (rule) next[id] = rule;
    else delete next[id];
    setFilters(next);
    pagination?.setPage(0);
  }
  function reset() {
    setFilters({});
    pagination?.setPage(0);
  }
  const tableName =
    name ??
    ariaLabel ??
    declared
      .slice(0, 3)
      .map((c) => c.label)
      .join(' · ');
  // Only text already visible on this page is copied. Editable values and hidden cells stay out.
  async function exportPage(copy: boolean) {
    const root = scroll.current;
    if (!root) return;
    const columns = model.visible.filter((c) => c.exportable !== false);
    const lines = [columns.map((c) => c.label)];
    for (const tr of root.querySelectorAll<HTMLTableRowElement>('tbody>tr')) {
      if (tr.closest('table') !== root.querySelector('table')) continue;
      const cells = Array.from(tr.cells);
      // A partial span is a field (e.g. a reason for missing profit), not a detail row.
      const byId = new Map(cells.filter((c) => c.dataset.id).map((c) => [c.dataset.id, c]));
      if (!byId.size) continue;
      lines.push(
        columns.map((c) => {
          const cell = byId.get(c.id);
          if (!cell) return '';
          const select = cell.querySelector('select');
          return (
            select?.selectedOptions[0]?.textContent ??
            cell.querySelector('[data-export-text]')?.textContent ??
            cell.innerText ??
            cell.textContent ??
            ''
          );
        }),
      );
    }
    const content = lines
      .map((line) =>
        line
          .map((value) => {
            const clean = value.replace(/[\t\r\n]+/g, ' ').trim();
            const safe = /^[=+@-]/.test(clean) ? "'" + clean : clean;
            return copy ? safe : '"' + safe.replaceAll('"', '""') + '"';
          })
          .join(copy ? '\t' : ';'),
      )
      .join('\r\n');
    if (copy) {
      try {
        await navigator.clipboard.writeText(content);
        setNotice('Görünür kayıtlar kopyalandı.');
      } catch {
        setNotice('Panoya erişilemedi. CSV olarak indirebilirsiniz.');
      }
    } else {
      const url = URL.createObjectURL(new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = gridId + '.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
  const selection = pageSelection
    ? pageSelection(page.map((b) => b.rows[0]!.key))
    : (first?.props.children ?? <span className="sr-only">Seçim</span>);
  return (
    <div
      className={css.root + ' ' + css.embedded}
      data-native-table={gridId}
      data-compact={compact}
      data-short={!fill && page.length < 6}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && panel && !e.defaultPrevented) {
          e.stopPropagation();
          setPanel(null);
        }
      }}
    >
      {(active.length > 0 || notice) && (
        <div className={css.chips} role="status">
          {active.map(([id, r]) => (
            <Button
              type="button"
              key={id}
              variant="ghost"
              size="sm"
              onClick={() => {
                apply(id, undefined);
              }}
            >
              {initial.find((c) => c.id === id)?.label} · {opNames[r.type]} “{r.filter}”<Icon icon={X} />
            </Button>
          ))}
          {active.length > 0 && (
            <Button type="button" size="sm" variant="ghost" onClick={reset}>
              Temizle
            </Button>
          )}
          {notice && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setNotice('')}>
              {notice}
              <Icon icon={X} />
            </Button>
          )}
        </div>
      )}
      <div ref={model.frame} className={css.frame} data-panel={!!panel} data-fill={!!fill}>
        <TableBody
          model={model}
          name={tableName}
          filters={filters}
          apply={apply}
          sort={sort}
          changeSort={(s) => {
            setSort(s);
            pagination?.setPage(0);
          }}
          selection={selection}
          empty={
            !page.length && (
              <>{active.length ? 'Filtrelere uygun kayıt bulunamadı.' : 'Gösterilecek kayıt yok.'}</>
            )
          }
          className={className}
        >
          {page.map((block) => (
            <tbody key={block.key}>
              {block.rows.map(({ key, row, cells, full }) => {
                const props = row.props as HTMLAttributes<HTMLTableRowElement>;
                const slots = model.visible.map((c) => cells[positions.get(c.id) ?? -1]);
                return (
                  <tr key={key} {...props}>
                    {full ? (
                      <td
                        colSpan={Math.max(1, model.visible.length + (hasCheck ? 1 : 0))}
                        className={cells[0]!.props.className}
                      >
                        {cells[0]!.props.children}
                      </td>
                    ) : (
                      <>
                        {hasCheck && <td className={css.check}>{cells[0]?.props.children}</td>}
                        {model.visible.map((c, i) => {
                          const cell = slots[i];
                          if (!cell || slots[i - 1] === cell) return null;
                          const { className, style, ...props } = cell.props;
                          let span = 1;
                          while (slots[i + span] === cell) span++;
                          return (
                            <td
                              key={c.id}
                              {...props}
                              data-id={c.id}
                              data-pin={c.pin}
                              colSpan={span > 1 ? span : undefined}
                              className={className}
                              style={{ ...style, position: 'static', ...position(c) }}
                            />
                          );
                        })}
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          ))}
        </TableBody>
        <SideTools
          panel={panel}
          change={setPanel}
          model={model}
          filters={filters}
          clear={reset}
          apply={apply}
          actions={
            <div className={css.utilities}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                icon={Rows3}
                title="Satır sıklığı"
                aria-label="Sık görünüm"
                aria-pressed={compact}
                onClick={() => setCompact(!compact)}
              />
              {!grouped && (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={Copy}
                    title="Sayfayı kopyala"
                    aria-label="Sayfayı kopyala"
                    disabled={!page.length}
                    onClick={() => exportPage(true)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={Download}
                    title="Sayfayı CSV olarak indir"
                    aria-label="Sayfayı CSV olarak indir"
                    disabled={!page.length}
                    onClick={() => exportPage(false)}
                  />
                </>
              )}
            </div>
          }
        />
      </div>
    </div>
  );
}
