import { useRef, useState, useEffect, type CSSProperties } from 'react';
import { Button } from '@/components/ui';
import { Icon, ArrowUp, ArrowDown, EllipsisVertical, ListFilter, Pin, X } from '@/components/icon';
import type { Filters } from './filters';
import { clamp, type Id, type Sort } from './model';
import { dropZone, handleDrag, FilterEditor, type ApplyRule } from './panels';
import type { Model } from './use-columns';
import css from './table.module.css';

type Popup = { id: Id; mode: 'menu' | 'filter'; anchor: HTMLButtonElement; left: number; top: number };
export function position(column: Model['visible'][number]): CSSProperties {
  return column.pin ? { position: 'sticky', [column.pin]: column.offset } : {};
}
export function TableBody({
  name,
  filters,
  apply,
  model,
  sort,
  changeSort,
  selection,
  children,
  empty,
  className,
}: {
  name: string;
  filters: Filters;
  apply: ApplyRule;
  model: Model;
  sort: Sort | null;
  changeSort: (next: Sort | null) => void;
  selection?: React.ReactNode;
  children: React.ReactNode;
  empty?: React.ReactNode;
  className?: string;
}) {
  const { visible, update, move, reset, autoFit, leading: selectWidth } = model;
  const [popup, setPopup] = useState<Popup | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const drag = useRef<Id | null>(null);
  const resize = useRef<{ id: Id; x: number; width: number } | null>(null);
  const header = popup ? model.sorted.find((c) => c.id === popup.id) : null;
  function close() {
    setPopup(null);
    popup?.anchor.focus({ preventScroll: true });
  }
  function open(id: Id, mode: Popup['mode'], anchor: HTMLButtonElement) {
    if (popup?.id === id && popup.mode === mode) {
      close();
      return;
    }
    const rect = anchor.getBoundingClientRect();
    setPopup({
      id,
      mode,
      anchor,
      top: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - (mode === 'menu' ? 355 : 235))),
      left: Math.max(8, Math.min(rect.right - 245, window.innerWidth - 278)),
    });
  }
  useEffect(() => {
    if (!popup) return;
    const outside = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !popup.anchor.contains(e.target as Node))
        setPopup(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPopup(null);
        popup.anchor.focus();
      }
    };
    const hide = () => setPopup(null);
    const viewport = model.scroll.current;
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc, true);
    window.addEventListener('resize', hide);
    viewport?.addEventListener('scroll', hide);
    if (popup.mode === 'menu')
      menu.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc, true);
      window.removeEventListener('resize', hide);
      viewport?.removeEventListener('scroll', hide);
    };
  }, [popup, model.scroll]);
  const width = selectWidth + visible.reduce((sum, c) => sum + c.width, 0);
  return (
    <>
      <div
        className={css.viewport}
        ref={model.scroll}
        tabIndex={0}
        role="region"
        aria-label={name + ' tablosu'}
      >
        <table
          className={[css.table, className].filter(Boolean).join(' ')}
          aria-label={name}
          style={{ width }}
        >
          <colgroup>
            {selectWidth > 0 && <col style={{ width: selectWidth }} />}
            {visible.map((c) => (
              <col key={c.id} style={{ width: c.width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {selectWidth > 0 && (
                <th scope="col" className={css.check}>
                  {selection}
                </th>
              )}
              {visible.map((c) => {
                const { id } = c;
                const current = sort?.id === id ? sort.direction : null;
                const { label } = c;
                const enabled = c.kind !== 'none';
                return (
                  <th
                    key={id}
                    scope="col"
                    aria-label={label}
                    data-id={id}
                    data-pin={c.pin}
                    style={position(c)}
                    aria-sort={
                      current === 'asc' ? 'ascending' : current === 'desc' ? 'descending' : undefined
                    }
                    {...dropZone(drag, id, move)}
                  >
                    <div className={css.heading}>
                      <span className={css.drag} title={c.hint ?? label} {...handleDrag(drag, id)}>
                        {c.sortable !== false && enabled ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className={css.sort}
                            aria-label={label + ' sırala'}
                            title={c.hint ?? label + ' · Sırala veya sürükle'}
                            onClick={() =>
                              changeSort(
                                current === 'desc'
                                  ? null
                                  : { id, direction: current === 'asc' ? 'desc' : 'asc' },
                              )
                            }
                          >
                            {c.header ?? label}
                            {current && <Icon icon={current === 'asc' ? ArrowUp : ArrowDown} />}
                          </Button>
                        ) : (
                          (c.header ?? label)
                        )}
                      </span>
                      {c.help}
                      {enabled && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          icon={ListFilter}
                          data-active={!!filters[id]}
                          aria-label={label + ' filtresi'}
                          aria-haspopup="dialog"
                          aria-expanded={popup?.id === id && popup.mode === 'filter'}
                          onClick={(e) => open(id, 'filter', e.currentTarget)}
                        />
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        icon={EllipsisVertical}
                        aria-label={label + ' menüsü'}
                        aria-haspopup="dialog"
                        aria-expanded={popup?.id === id && popup.mode === 'menu'}
                        onClick={(e) => open(id, 'menu', e.currentTarget)}
                      />
                    </div>
                    <span
                      role="separator"
                      aria-orientation="vertical"
                      title="Sürükleyerek genişletin, otomatik sığdırmak için çift tıklayın"
                      aria-label={label + ' genişliği'}
                      aria-valuemin={clamp(id, 0)}
                      aria-valuemax={Math.max(c.width, 580)}
                      aria-valuenow={c.width}
                      tabIndex={0}
                      className={css.resize}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                          e.preventDefault();
                          update(id, { width: clamp(id, c.width + (e.key === 'ArrowLeft' ? -10 : 10)) });
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          autoFit(id);
                        }
                      }}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        resize.current = { id, x: e.clientX, width: c.width };
                      }}
                      onPointerMove={(e) => {
                        const start = resize.current;
                        if (start?.id === id && e.currentTarget.hasPointerCapture(e.pointerId))
                          update(id, { width: clamp(id, start.width + e.clientX - start.x) });
                      }}
                      onLostPointerCapture={() => {
                        resize.current = null;
                      }}
                      onDoubleClick={() => autoFit(id)}
                    />
                  </th>
                );
              })}
            </tr>
          </thead>
          {children}
        </table>
        {empty && <div className={css.empty}>{empty}</div>}
      </div>
      {popup && header && (
        <div
          className={css.pop}
          role="dialog"
          aria-label={header.label + (popup.mode === 'filter' ? ' filtresi' : ' menüsü')}
          ref={menu}
          style={{ left: popup.left, top: popup.top }}
        >
          <div className={css.sideTop}>
            <strong>{header.label}</strong>
            <Button type="button" icon={X} variant="ghost" aria-label="Kapat" size="sm" onClick={close} />
          </div>
          {popup.mode === 'filter' ? (
            <FilterEditor column={header} rule={filters[header.id]} apply={apply} close={close} />
          ) : (
            <div className={css.menu}>
              {(['left', 'right'] as const).map((side) => (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  key={side}
                  icon={Pin}
                  aria-pressed={header.pin === side}
                  onClick={() => {
                    update(header.id, { pin: header.pin === side ? null : side });
                    close();
                  }}
                >
                  {header.pin === side
                    ? 'Sabitlemeyi kaldır'
                    : side === 'left'
                      ? 'Sola sabitle'
                      : 'Sağa sabitle'}
                </Button>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  autoFit(header.id);
                  close();
                }}
              >
                İçeriğe sığdır
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  autoFit();
                  close();
                }}
              >
                Tüm sütunları sığdır
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={visible.length === 1}
                onClick={() => {
                  update(header.id, { visible: false });
                  close();
                }}
              >
                Sütunu gizle
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  reset();
                  close();
                }}
              >
                Sütunları sıfırla
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
