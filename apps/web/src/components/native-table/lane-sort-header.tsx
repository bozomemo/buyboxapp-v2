'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, ChevronDown, Icon, RotateCcw } from '@/components/icon';
import { basisNames, type Basis, type LaneSort } from './lane-sort';
import css from './lane-sort.module.css';

const choices = Object.keys(basisNames) as Basis[];

export function LaneSortHeader<Id extends string>({
  id,
  label,
  title = label,
  sort,
  change,
  extremes,
}: {
  id: Id;
  label: string;
  title?: string;
  sort: LaneSort<Id> | null;
  change: (sort: LaneSort<Id> | null) => void;
  extremes?: readonly [string, string];
}) {
  function caption(choice: Basis) {
    if (extremes && (choice === 'min' || choice === 'max')) return extremes[choice === 'min' ? 0 : 1];
    return basisNames[choice];
  }
  const current = sort?.id === id ? sort : null;
  const basis = current ? (current.basis ?? 'min') : null;
  const anchor = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const popupId = useId();

  function close() {
    setPosition(null);
    anchor.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!position) return;
    const dismiss = () => setPosition(null);
    function outside(event: Event) {
      if (
        event.target instanceof Node &&
        !anchor.current?.contains(event.target) &&
        !menu.current?.contains(event.target)
      )
        dismiss();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    }
    const viewport = anchor.current?.closest('[role="region"]');
    // A scroll that revealed the header can finish dispatching just after the click.
    const scrollLeft = viewport?.scrollLeft;
    const scrollTop = viewport?.scrollTop;
    const { scrollX, scrollY } = window;
    function moved() {
      if (
        viewport?.scrollLeft !== scrollLeft ||
        viewport?.scrollTop !== scrollTop ||
        window.scrollX !== scrollX ||
        window.scrollY !== scrollY
      )
        dismiss();
    }
    const node = menu.current;
    (node?.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? node?.querySelector('button'))?.focus(
      { preventScroll: true },
    );
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    viewport?.addEventListener('scroll', moved);
    window.addEventListener('scroll', moved);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
      viewport?.removeEventListener('scroll', moved);
      window.removeEventListener('scroll', moved);
      window.removeEventListener('resize', dismiss);
    };
  }, [position]);

  function toggle() {
    if (position) return close();
    const rect = anchor.current!.getBoundingClientRect();
    setPosition({
      left: Math.max(8, Math.min(rect.left - 6, window.innerWidth - 240)),
      top: Math.max(8, Math.min(rect.bottom + 7, window.innerHeight - 258)),
    });
  }

  const selected = basis && caption(basis);
  const reverse = current?.direction === 'asc' ? 'desc' : 'asc';
  const reverseLabel = label + (reverse === 'desc' ? ' azalan sırala' : ' artan sırala');
  return (
    <span className={css.header}>
      <button
        ref={anchor}
        type="button"
        className={css.trigger}
        onClick={toggle}
        aria-label={label + ' sırala'}
        aria-haspopup="dialog"
        aria-expanded={!!position}
        aria-controls={position ? popupId : undefined}
        title={selected ? label + ' · ' + selected + ' · Ölçütü değiştir' : label + ' · Sıralama ölçütü seç'}
      >
        <span>{label}</span>
        {selected ? <span className={css.basis}>{selected}</span> : <Icon icon={ChevronDown} />}
      </button>
      {current && (
        <button
          type="button"
          className={css.reverse}
          aria-label={reverseLabel}
          title={reverseLabel}
          onClick={() => change({ ...current, direction: reverse })}
        >
          <Icon icon={current.direction === 'asc' ? ArrowUp : ArrowDown} />
        </button>
      )}
      {position &&
        createPortal(
          <div
            className={css.menu}
            style={position}
            role="dialog"
            id={popupId}
            aria-label={label + ' sıralama ölçütü'}
            ref={menu}
          >
            <strong>{title}</strong>
            {choices.map((choice) => (
              <button
                type="button"
                key={choice}
                aria-pressed={choice === basis}
                onClick={() => {
                  close();
                  change({
                    id,
                    basis: choice,
                    direction: current?.direction ?? (choice === 'max' ? 'desc' : 'asc'),
                  });
                }}
              >
                {caption(choice)}
                {choice === basis && <Icon icon={Check} />}
              </button>
            ))}
            {current && (
              <button
                className={css.clear}
                type="button"
                onClick={() => {
                  close();
                  change(null);
                }}
              >
                Sıralamayı kaldır <Icon icon={RotateCcw} />
              </button>
            )}
          </div>,
          document.body,
        )}
    </span>
  );
}
