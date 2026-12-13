import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { Button, TextInput, Select } from '@/components/ui';
import {
  Icon,
  ArrowDown,
  ArrowUp,
  Columns3,
  ListFilter,
  GripVertical,
  Search,
  X,
  Pin,
  RotateCcw,
  ChevronDown,
} from '@/components/icon';
import { foldSearch, type Filters, operators, comparisons } from './filters';
import type { Column, Id } from './model';
import type { Model } from './use-columns';
import css from './table.module.css';

export type Panel = 'columns' | 'filters' | null;
type Rule = Filters[string];
export type ApplyRule = (id: Id, rule?: Rule) => void;
export const opNames = {
  lessThan: 'Küçüktür',
  greaterThan: 'Büyüktür',
  lessOrEqual: 'Küçük veya eşit',
  greaterOrEqual: 'Büyük veya eşit',
  contains: 'İçerir',
  notContains: 'İçermez',
  equals: 'Eşittir',
  notEqual: 'Eşit değildir',
  startsWith: 'İle başlar',
  endsWith: 'İle biter',
};
export function FilterEditor({
  column,
  rule,
  apply,
  close,
}: {
  column: Column;
  rule?: Rule;
  apply: ApplyRule;
  close?: () => void;
}) {
  const { id, label, kind } = column;
  const typed = kind === 'number' || kind === 'date';
  const initial = typed ? 'equals' : 'contains';
  const [type, setType] = useState<Rule['type']>(rule?.type ?? initial);
  const [value, setValue] = useState(rule?.filter ?? '');
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (close) input.current?.focus();
    return () => clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    // Do not replace an in-progress edit with an older server response.
    if (document.activeElement === input.current || timer.current !== undefined) return;
    setValue(rule?.filter ?? '');
    setType(rule?.type ?? initial);
  }, [rule?.filter, rule?.type]);
  function submit(text: string, op: Rule['type']) {
    clearTimeout(timer.current);
    timer.current = undefined;
    apply(id, text.trim() ? { filter: text.trim(), type: op } : undefined);
  }
  function change(text: string, op: Rule['type']) {
    setType(op);
    setValue(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => submit(text, op), 450);
  }
  return (
    <div
      className={css.editor}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.target !== input.current) return;
        e.preventDefault();
        submit(value, type);
        close?.();
      }}
    >
      <Select
        aria-label={label + ' koşulu'}
        value={type}
        options={(typed ? comparisons : operators).map((op) => ({ label: opNames[op], value: op }))}
        onChange={(e) => change(value, e.target.value as Rule['type'])}
      />
      <TextInput
        ref={input}
        aria-label={label + ' filtre değeri'}
        type={kind === 'date' ? 'date' : 'search'}
        inputMode={kind === 'number' ? 'decimal' : undefined}
        value={value}
        placeholder="Filtre değeri…"
        onChange={(e) => change(e.target.value, type)}
      />
      <div>
        <Button
          size="sm"
          type="button"
          variant="ghost"
          onClick={() => {
            setValue('');
            setType(initial);
            submit('', initial);
            close?.();
          }}
        >
          Sıfırla
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            submit(value, type);
            close?.();
          }}
        >
          Uygula
        </Button>
      </div>
    </div>
  );
}
export function dropZone(source: React.MutableRefObject<Id | null>, id: Id, onDrop: (a: Id, b: Id) => void) {
  return {
    onDragOver: (e: DragEvent<HTMLElement>) => {
      if (source.current) {
        e.preventDefault();
        e.currentTarget.dataset.drop = 'true';
      }
    },
    onDragLeave: (e: DragEvent<HTMLElement>) => {
      delete e.currentTarget.dataset.drop;
    },
    onDrop: (e: DragEvent<HTMLElement>) => {
      e.preventDefault();
      delete e.currentTarget.dataset.drop;
      if (source.current) onDrop(source.current, id);
      source.current = null;
    },
  };
}
export function handleDrag(source: React.MutableRefObject<Id | null>, id: Id) {
  return {
    draggable: true,
    onDragStart: (e: DragEvent<HTMLElement>) => {
      source.current = id;
      e.dataTransfer.setData('text/plain', id);
      e.dataTransfer.effectAllowed = 'move';
    },
    onDragEnd: () => {
      source.current = null;
    },
  };
}
export function SideTools({
  panel,
  change,
  model,
  filters,
  apply,
  clear,
  actions,
}: {
  panel: Panel;
  change: (panel: Panel) => void;
  model: Model;
  filters: Filters;
  apply: ApplyRule;
  clear: () => void;
  actions?: React.ReactNode;
}) {
  const { sorted: columns, save, move, reset } = model;
  const toolsId = useId();
  const canFilter = columns.some((c) => c.kind !== 'none');
  const [search, setSearch] = useState('');
  const source = useRef<Id | null>(null);
  const visibleCount = columns.filter((c) => c.visible).length;
  const active = Object.keys(filters).length;
  const matched = columns.filter(
    (c) => (panel === 'columns' || c.kind !== 'none') && foldSearch(c.label).includes(foldSearch(search)),
  );
  const heading = panel === 'columns' ? 'Kolonlar' : 'Filtreler';
  return (
    <>
      {panel && (
        <aside className={css.sidebar} aria-label={heading} id={toolsId}>
          <div className={css.sideTop}>
            <strong>{heading}</strong>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              icon={X}
              aria-label="Paneli kapat"
              onClick={() => change(null)}
            />
          </div>
          <div className={css.sideSearch}>
            <TextInput
              type="search"
              className="w-full"
              icon={Search}
              aria-label="Sütun ara"
              placeholder="Sütun ara"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {panel === 'columns' ? (
            <div className={css.sideBarActions}>
              <span>
                {visibleCount} / {columns.length} görünür
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => save(columns.map((c) => ({ ...c, visible: true })))}
              >
                Tümünü göster
              </Button>
            </div>
          ) : (
            <div className={css.sideBarActions}>
              <span>{active} etkin filtre</span>
              <Button type="button" variant="ghost" disabled={!active} size="sm" onClick={clear}>
                Filtreleri temizle
              </Button>
            </div>
          )}
          <div className={css.sideBody}>
            {!matched.length && <p className={css.noMatch}>Sütun bulunamadı.</p>}
            {matched.map((column) => {
              const { id, visible, label } = column;
              const index = columns.indexOf(column);
              const previous = columns[index - 1],
                next = columns[index + 1];
              const rule = filters[id];
              if (panel === 'filters')
                return (
                  <details key={id} open={!!rule || undefined} className={css.detail}>
                    <summary>
                      <span>
                        {label}
                        {rule && (
                          <small>
                            {opNames[rule.type]} · {rule.filter}
                          </small>
                        )}
                      </span>
                      <Icon icon={ChevronDown} />
                    </summary>
                    <FilterEditor column={column} rule={rule} apply={apply} />
                  </details>
                );
              return (
                <div key={id} className={css.option} {...dropZone(source, id, move)}>
                  <span {...handleDrag(source, id)} title="Sürükleyerek sırala">
                    <Icon icon={GripVertical} />
                  </span>
                  <label>
                    <input
                      type="checkbox"
                      checked={visible}
                      disabled={visible && visibleCount === 1}
                      onChange={() =>
                        save(columns.map((c) => (c.id === id ? { ...c, visible: !c.visible } : c)))
                      }
                    />
                    {label}
                    {column.pin && <Icon icon={Pin} />}
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    icon={ArrowUp}
                    disabled={!previous}
                    aria-label={label + ' yukarı taşı'}
                    onClick={() => previous && move(id, previous.id)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    icon={ArrowDown}
                    disabled={!next}
                    aria-label={label + ' aşağı taşı'}
                    onClick={() => next && move(id, next.id)}
                  />
                </div>
              );
            })}
          </div>
          {panel === 'columns' && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={css.reset}
              icon={RotateCcw}
              onClick={reset}
            >
              Varsayılan düzene dön
            </Button>
          )}
        </aside>
      )}
      <div className={css.rail}>
        {(['columns', 'filters'] as const)
          .filter((key) => key === 'columns' || canFilter)
          .map((key) => (
            <Button
              type="button"
              key={key}
              variant="ghost"
              size="sm"
              aria-label={key === 'columns' ? 'Kolonlar' : 'Filtreler'}
              title={key === 'columns' ? 'Kolonlar' : 'Filtreler'}
              aria-expanded={panel === key}
              aria-controls={panel === key ? toolsId : undefined}
              onClick={() => {
                setSearch('');
                change(panel === key ? null : key);
              }}
            >
              <Icon icon={key === 'columns' ? Columns3 : ListFilter} />
              {key === 'columns' ? 'Kolonlar' : 'Filtreler'}
              {key === 'filters' && active > 0 && <b>{active}</b>}
            </Button>
          ))}
        {actions}
      </div>
    </>
  );
}
