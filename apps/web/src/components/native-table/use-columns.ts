import { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { ordered, type Column, move, layout, clamp, restore } from './model';

export function useColumns(
  initial: Column[],
  storage: string,
  values: (id: string) => string[],
  options: {
    managed?: readonly string[];
    leading?: number;
    fill?: boolean;
    fitPage?: boolean;
    legacy?: string;
    onSave?: (next: Column[], reset: boolean) => void;
  } = {},
) {
  const [prefs, setPrefs] = useState<{ key: string; raw: string | null }>();
  const leading = options.leading ?? 0;
  const saved = restore(prefs?.key === storage ? prefs.raw : null, initial);
  // A screen with its own column picker remains the source of truth for visibility.
  // The old picker only knows the data fields. Keep extra columns (e.g. actions)
  // in their saved slots while reflecting changes made through either control.
  const managed = new Set(options.managed);
  const fields = initial.filter((c) => managed.has(c.id));
  let fieldIndex = 0;
  const columns = saved.map((entry) => {
    if (!managed.has(entry.id)) return entry;
    const column = fields[fieldIndex++]!;
    const settings = saved.find((p) => p.id === column.id)!;
    return { ...column, pin: settings.pin, sized: settings.sized };
  });
  const scroll = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const footer = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(0);
  const { legacy, fill, fitPage } = options;
  useEffect(() => {
    try {
      setPrefs({
        key: storage,
        raw: localStorage.getItem(storage) ?? (legacy ? localStorage.getItem(legacy) : null),
      });
    } catch {
      /* Optional preference */
    }
  }, [storage, legacy]);
  useLayoutEffect(() => {
    const host = scroll.current,
      box = frame.current,
      foot = footer.current;
    if (!host || !box) return;
    let raf = 0;
    function measure() {
      if (!host || !box) return;
      if (fill) {
        const height =
          (window.visualViewport?.height ?? window.innerHeight) -
          Math.max(0, box.getBoundingClientRect().top) -
          (foot?.offsetHeight ?? 0) -
          20;
        box.style.height = Math.max(265, Math.floor(height)) + 'px';
      }
      if (fitPage) {
        // Reserve space for the pager on the main lists. Lower sections keep their natural cap.
        const viewport = window.visualViewport?.height ?? window.innerHeight;
        const top = box.getBoundingClientRect().top + window.scrollY;
        const limit =
          top < viewport * 0.62
            ? Math.max(296, Math.floor(viewport - top - 82))
            : Math.floor(viewport * 0.68);
        box.style.maxHeight = limit + 'px';
      }
      setWidth(host.clientWidth);
    }
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(schedule);
    for (const el of [
      host,
      foot,
      box.parentElement,
      box.previousElementSibling,
      box.closest('main'),
      box.parentElement?.parentElement?.previousElementSibling,
    ])
      if (el) observer.observe(el);
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
    };
  }, [fill, fitPage]);
  const visible = layout(columns, width, leading);
  const sorted = ordered(columns);
  function save(next: Column[], reset = false) {
    const raw = JSON.stringify(
      next.map(({ id, pin, width, visible, sized }) => ({ id, pin, width, visible, sized })),
    );
    setPrefs({ key: storage, raw });
    try {
      localStorage.setItem(storage, raw);
    } catch {
      /* In-memory only */
    }
    options.onSave?.(next, reset);
  }
  function update(id: string, patch: Partial<Pick<Column, 'pin' | 'visible' | 'width'>>) {
    save(
      columns.map((c) => (c.id === id ? { ...c, ...patch, sized: patch.width !== undefined || c.sized } : c)),
    );
  }
  function autoFit(key?: string) {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return;
    ctx.font = '600 13px ' + getComputedStyle(scroll.current ?? document.body).fontFamily;
    save(
      columns.map((c) => {
        if (key && c.id !== key) return c;
        const padding = c.id === 'price' ? 145 : c.id === 'match' ? 62 : 34;
        const width = values(c.id).reduce(
          (w, v) => Math.max(w, ctx.measureText(v).width + padding),
          ctx.measureText(c.label).width + 70,
        );
        return { ...c, sized: true, width: clamp(c.id, width) };
      }),
    );
  }
  return {
    frame,
    footer,
    scroll,
    visible,
    sorted,
    leading,
    update,
    save,
    autoFit,
    reset: () => save(initial, true),
    move: (a: string, b: string) => save(move(sorted, a, b)),
  };
}
export type Model = ReturnType<typeof useColumns>;
