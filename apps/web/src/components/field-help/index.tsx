'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CircleHelp, Icon } from '@/components/icon';
import css from './help.module.css';

type Props = { label: string; text?: string };

// A sibling of the label or sort control. Portalling keeps the explanation
// visible even in sticky table headers and horizontally scrolled containers.
export function Help({ label, text }: Props) {
  return text ? <HelpButton label={label} text={text} /> : null;
}

function HelpButton({ label, text }: Required<Props>) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [mode, setMode] = useState<'hidden' | 'preview' | 'pinned'>('hidden');
  const open = mode !== 'hidden';

  function cancelHide() {
    clearTimeout(hideTimer.current);
  }
  function close() {
    cancelHide();
    setMode('hidden');
  }
  function preview() {
    cancelHide();
    setMode((value) => (value === 'pinned' ? value : 'preview'));
  }
  function leave() {
    cancelHide();
    hideTimer.current = setTimeout(() => setMode((value) => (value === 'preview' ? 'hidden' : value)), 160);
  }

  useEffect(() => cancelHide, []);
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = button.current!;
    const panel = tip.current!;
    function position() {
      const box = trigger.getBoundingClientRect();
      const w = document.documentElement.clientWidth;
      const h = window.innerHeight;
      if (box.bottom < 0 || box.top > h || box.right < 0 || box.left > w) {
        close();
        return;
      }
      const below = h - box.bottom,
        above = box.top;
      const up = below < panel.scrollHeight + 18 && above > below;
      panel.style.maxHeight = Math.max(48, (up ? above : below) - 18) + 'px';
      const x = Math.min(w - panel.offsetWidth - 10, box.left + box.width / 2 - panel.offsetWidth / 2);
      panel.style.left = Math.max(10, x) + 'px';
      panel.style.top = Math.max(8, up ? box.top - panel.offsetHeight - 6 : box.bottom + 6) + 'px';
    }
    function outside(event: Event) {
      const target = event.target as Node;
      if (!trigger.contains(target) && !panel.contains(target)) close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    }
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={css.trigger}
        aria-label={label + ' hakkında bilgi'}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') preview();
        }}
        onPointerLeave={leave}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) preview();
        }}
        onBlur={close}
        onClick={(e) => {
          e.stopPropagation();
          cancelHide();
          setMode((value) => (value === 'pinned' ? 'hidden' : 'pinned'));
        }}
      >
        <Icon icon={CircleHelp} size={16} />
      </button>
      {open &&
        createPortal(
          <span
            id={id}
            role="tooltip"
            className={css.tip}
            ref={tip}
            onPointerEnter={cancelHide}
            onPointerLeave={leave}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => e.stopPropagation()}
          >
            <strong>{label}</strong>
            {text}
          </span>,
          document.body,
        )}
    </>
  );
}
