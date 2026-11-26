import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { Copy, FileOutput, LayoutGrid, Plus, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import { useStore, useT } from '../store';
import { openMenu } from './kit';
import { Thumb } from './Thumb';
import {
  deletePages,
  duplicatePages,
  extractPages,
  insertBlankAfter,
  movePages,
  openInOrganiser,
  rotatePages,
} from '../features/page-strip-menu/actions';
import '../features/page-strip-menu/page-strip.css';

const st = useStore.getState;

/**
 * The page strip: click goes to a page, Ctrl/Shift+click selects pages, right-click
 * opens the page menu, drag reorders, and with the focus in the strip the arrows move,
 * Enter opens and Delete deletes.
 */
export function ThumbRail() {
  const pages = useStore((s) => s.pages);
  const current = useStore((s) => s.current);
  const selected = useStore((s) => s.selected);
  const annots = useStore((s) => s.annots);
  const goTo = useStore((s) => s.goTo);
  const t = useT();
  const list = useRef<HTMLElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const [focusIdx, setFocusIdx] = useState(-1);
  const [drop, setDrop] = useState<number | null>(null);
  const dragging = useRef<string[]>([]);
  const sel = useMemo(() => new Set(selected), [selected]);
  const marks = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of annots) m.set(a.pageKey, (m.get(a.pageKey) ?? 0) + 1);
    return m;
  }, [annots]);
  // the item that takes Tab: the focused one, else the page in view
  const tabStop = focusIdx >= 0 && focusIdx < pages.length ? focusIdx : Math.min(current, pages.length - 1);

  useEffect(() => {
    list.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const focusItem = (i: number) => {
    setFocusIdx(i);
    items.current[i]?.focus();
    items.current[i]?.scrollIntoView({ block: 'nearest' });
  };

  /** Pages a menu or key acts on: the selection when `key` is part of it, else `key` alone. */
  const scope = (key: string) => (sel.has(key) ? selected : [key]);

  const onClick = (e: MouseEvent, i: number) => {
    const key = pages[i].key;
    setFocusIdx(i);
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      // the first Ctrl+click starts from the page in view, the way a list does
      if (!st().anchor && !st().selected.length && e.shiftKey) st().select([pages[current].key], pages[current].key);
      st().clickSelect(key, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
      return;
    }
    st().select([], key);
    goTo(i);
  };

  const onMenu = (e: MouseEvent, i: number) => {
    e.preventDefault();
    const key = pages[i].key;
    if (!sel.has(key)) st().select([key], key);
    setFocusIdx(i);
    const keys = scope(key);
    const n = keys.length;
    const what = n === 1 ? 'page' : `${n} pages`;
    const lastKey = pages.filter((p) => keys.includes(p.key)).pop()?.key ?? key;
    openMenu({ x: e.clientX, y: e.clientY }, [
      { label: 'Rotate left', icon: RotateCcw, run: () => rotatePages(keys, -90) },
      { label: 'Rotate right', icon: RotateCw, run: () => rotatePages(keys, 90) },
      'separator',
      { label: n === 1 ? 'Insert blank page after' : 'Insert blank page after these', icon: Plus, run: () => void insertBlankAfter(lastKey) },
      { label: `Duplicate ${what}`, icon: Copy, run: () => duplicatePages(keys) },
      { label: `Extract ${what} as PDF…`, icon: FileOutput, run: () => extractPages(keys) },
      'separator',
      { label: 'Open in Organise pages', icon: LayoutGrid, run: () => openInOrganiser(keys) },
      'separator',
      {
        label: `Delete ${what}`,
        icon: Trash2,
        danger: true,
        shortcut: 'Delete',
        disabled: n >= pages.length,
        run: () => deletePages(keys),
      },
    ]);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || !pages.length) return;
    const n = pages.length;
    const cur = focusIdx >= 0 && focusIdx < n ? focusIdx : Math.min(current, n - 1);
    const mod = e.ctrlKey || e.metaKey;
    let to = -1;
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        to = cur + 1;
        break;
      case 'ArrowUp':
      case 'ArrowLeft':
        to = cur - 1;
        break;
      case 'Home':
        to = 0;
        break;
      case 'End':
        to = n - 1;
        break;
      case 'Enter':
        if (mod) return;
        e.preventDefault();
        e.stopPropagation();
        st().select([], pages[cur].key);
        goTo(cur);
        return;
      case ' ':
        if (mod) return;
        e.preventDefault();
        e.stopPropagation();
        st().clickSelect(pages[cur].key, { ctrl: true, shift: false });
        return;
      case 'Delete':
      case 'Backspace':
        if (mod) return;
        e.preventDefault();
        e.stopPropagation();
        deletePages(st().selected.length ? st().selected : [pages[cur].key]);
        // keep the focus in the strip, on the page that took the deleted one's place
        setTimeout(() => focusItem(Math.min(cur, st().pages.length - 1)), 0);
        return;
      case 'Escape':
        if (!st().selected.length) return;
        e.preventDefault();
        e.stopPropagation();
        st().select([], null);
        return;
      case 'a':
      case 'A':
        if (!mod) return;
        e.preventDefault();
        e.stopPropagation();
        st().select(
          pages.map((p) => p.key),
          pages[0].key,
        );
        return;
      default:
        return;
    }
    if (mod) return;
    e.preventDefault();
    e.stopPropagation();
    to = Math.max(0, Math.min(n - 1, to));
    if (e.shiftKey) {
      if (!st().anchor || !st().selected.length) st().select([pages[cur].key], pages[cur].key);
      st().clickSelect(pages[to].key, { ctrl: false, shift: true });
    }
    focusItem(to);
  };

  /* ----- drag to reorder ----- */
  const dropIndexAt = (y: number): number => {
    let best = pages.length;
    for (let i = 0; i < items.current.length; i++) {
      const el = items.current[i];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (y < r.top + r.height / 2) {
        best = i;
        break;
      }
    }
    return best;
  };

  const onDragStart = (e: DragEvent, i: number) => {
    const key = pages[i].key;
    dragging.current = scope(key);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'kagiz-pages');
    if (dragging.current.length > 1) {
      const ghost = document.createElement('div');
      ghost.className = 'og-ghost strip-ghost';
      ghost.textContent = `${dragging.current.length} pages`;
      document.body.appendChild(ghost);
      e.dataTransfer.setDragImage(ghost, 16, 16);
      setTimeout(() => ghost.remove(), 0);
    }
  };

  const onDragOver = (e: DragEvent) => {
    if (!dragging.current.length) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const at = dropIndexAt(e.clientY);
    if (at !== drop) setDrop(at);
    // scroll the strip near its edges
    const box = list.current?.getBoundingClientRect();
    if (box && list.current) {
      if (e.clientY < box.top + 36) list.current.scrollTop -= 12;
      else if (e.clientY > box.bottom - 36) list.current.scrollTop += 12;
    }
  };

  const endDrag = () => {
    dragging.current = [];
    setDrop(null);
  };

  const onDrop = (e: DragEvent) => {
    if (!dragging.current.length) return;
    e.preventDefault();
    const keys = dragging.current;
    const at = dropIndexAt(e.clientY);
    endDrag();
    const before = st().pages;
    movePages(keys, at);
    const after = st().pages;
    if (after !== before) {
      const first = after.findIndex((p) => p.key === keys[0]);
      if (first >= 0) goTo(first);
    }
  };

  return (
    <nav
      className={`rail${drop !== null ? ' is-dropping' : ''}`}
      aria-label={t('thumbs')}
      ref={list}
      onKeyDown={onKeyDown}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragLeave={(e) => {
        if (!list.current?.contains(e.relatedTarget as Node | null)) setDrop(null);
      }}
    >
      {pages.map((p, i) => {
        const count = marks.get(p.key) ?? 0;
        const isSel = sel.has(p.key);
        return (
          <button
            key={p.key}
            ref={(el) => {
              items.current[i] = el;
            }}
            className={`rail-item${isSel ? ' is-selected' : ''}${drop === i ? ' drop-before' : ''}${drop === pages.length && i === pages.length - 1 ? ' drop-after' : ''}`}
            aria-current={i === current ? 'page' : undefined}
            aria-pressed={isSel}
            aria-label={`${t('page')} ${i + 1}${count ? `, ${count} ${count === 1 ? 'annotation' : 'annotations'}` : ''}`}
            tabIndex={i === tabStop ? 0 : -1}
            draggable
            onClick={(e) => onClick(e, i)}
            onContextMenu={(e) => onMenu(e, i)}
            onFocus={() => setFocusIdx(i)}
            onDragStart={(e) => onDragStart(e, i)}
            onDragEnd={endDrag}
          >
            <span className="strip-thumb">
              <Thumb page={p} width={92} />
              {count > 0 && (
                <span className="strip-badge" title={`${count} ${count === 1 ? 'annotation' : 'annotations'} on this page (not drawn in the thumbnail)`}>
                  {count}
                </span>
              )}
            </span>
            <span className="rail-num">{i + 1}</span>
          </button>
        );
      })}
    </nav>
  );
}
