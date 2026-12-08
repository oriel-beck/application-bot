'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CheckIcon, ChevronIcon, SearchIcon } from './icons';

export interface SelectOption<V extends string | number = string> {
  value: V;
  label: string;
  /** Shown before the label (e.g. a role's colour dot). */
  icon?: ReactNode;
  /** Muted text after the label. */
  hint?: string;
}

/** Above this many options the menu gets a search bar. */
const SEARCH_FROM = 8;

/**
 * A dropdown that looks the same on every device (no native picker sheet on phones). The menu is
 * `position: fixed` so cards with `overflow: hidden` and scrolling pages don't clip it.
 */
export function Select<V extends string | number = string>({
  value,
  onChange,
  options,
  placeholder = 'Choose…',
  disabled,
  searchable,
  className,
  style,
  'aria-label': ariaLabel
}: {
  value: V | null | undefined;
  onChange: (value: V) => void;
  options: SelectOption<V>[];
  placeholder?: string;
  disabled?: boolean;
  /** Defaults to "more than 8 options". */
  searchable?: boolean;
  className?: string;
  style?: React.CSSProperties;
  'aria-label'?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; maxHeight: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();

  const withSearch = searchable ?? options.length > SEARCH_FROM;
  const current = options.find((o) => o.value === value);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(q)) : options;
  }, [options, query]);

  const place = useCallback(() => {
    const rect = button.current?.getBoundingClientRect();
    if (!rect) return;
    const vw = window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const width = Math.min(Math.max(rect.width, 200), vw - 16);
    const left = Math.min(Math.max(8, rect.left), vw - width - 8);
    const below = vh - rect.bottom - 12;
    const above = rect.top - 12;
    // Open upwards only when there's clearly more room there.
    if (below < 220 && above > below)
      setPos({ left, width, bottom: vh - rect.top + 4, maxHeight: Math.min(above, 360) });
    else setPos({ left, width, top: rect.bottom + 4, maxHeight: Math.min(Math.max(below, 160), 360) });
  }, []);

  const close = useCallback((focusButton = true) => {
    setOpen(false);
    setQuery('');
    if (focusButton) button.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const i = options.findIndex((o) => o.value === value);
    setActive(Math.max(0, i));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t)) close(false);
    };
    const onMove = (e: Event) => {
      // Scrolling the menu's own list must not close it; scrolling the page repositions it.
      if (e.target instanceof Node && menu.current?.contains(e.target)) return;
      place();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    window.visualViewport?.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
      window.visualViewport?.removeEventListener('resize', onMove);
    };
  }, [open, close, place]);

  // Keep the highlighted option in view.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  // Focus the search bar with a mouse/keyboard; on touch screens wait for a tap (no surprise keyboard).
  useEffect(() => {
    if (open && withSearch && window.matchMedia('(pointer: fine)').matches) {
      menu.current?.querySelector('input')?.focus();
    }
  }, [open, withSearch]);

  const pick = (o: SelectOption<V>) => {
    onChange(o.value);
    close();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation(); // close only the menu, not a modal around it
      }
      close(e.key === 'Escape');
    } else if (
      withSearch &&
      e.key.length === 1 &&
      !e.ctrlKey &&
      !e.metaKey &&
      !(e.target instanceof HTMLInputElement)
    ) {
      // Typing while the button has focus goes to the search bar.
      menu.current?.querySelector('input')?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, shown.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (shown[active]) pick(shown[active]);
    }
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`select-button ${open ? 'open' : ''} ${className ?? ''}`}
        style={style}
        disabled={disabled}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={onKey}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
      >
        <span className={`select-value ${current ? '' : 'placeholder'}`}>
          {current?.icon}
          <span className="select-text">{current ? current.label : placeholder}</span>
          {current?.hint && <span className="select-hint">{current.hint}</span>}
        </span>
        <ChevronIcon size={16} className="select-chevron" />
      </button>
      {open && pos && (
        <div
          ref={menu}
          className="select-menu"
          style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}
          onKeyDown={onKey}
        >
          {withSearch && (
            <div className="model-search">
              <SearchIcon size={16} />
              <input
                placeholder="Search…"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                aria-controls={listId}
              />
            </div>
          )}
          <div className="select-list" role="listbox" id={listId} ref={list}>
            {shown.length === 0 && <p className="muted small pad">No matches.</p>}
            {shown.map((o, i) => (
              <button
                key={String(o.value)}
                type="button"
                role="option"
                aria-selected={o.value === value}
                data-index={i}
                className={`select-option ${i === active ? 'active' : ''}`}
                onPointerEnter={() => setActive(i)}
                onClick={() => pick(o)}
              >
                {o.icon}
                <span className="select-text">{o.label}</span>
                {o.hint && <span className="select-hint">{o.hint}</span>}
                {o.value === value && <CheckIcon size={15} className="select-check" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
