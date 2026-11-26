// The "Organise pages" screen: every page of the document as a thumbnail that can be
// selected, dragged into a new order, rotated, duplicated, deleted or extracted.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  BookOpen,
  Copy,
  FileOutput,
  FilePlus2,
  FileStack,
  Image as ImageIcon,
  ListChecks,
  MoreHorizontal,
  Plus,
  RotateCcw,
  RotateCw,
  Trash2,
  ArrowUpDown,
} from 'lucide-react';
import { allCommands } from '../features/api';
import { blankPdf } from '../features/page-insert/build';
import { describeSize, freshKey, loadSource, pageSize, type PageRef } from '../doc';
import { useStore } from '../store';
import { IconButton, openMenu, type MenuItem } from './kit';
import './pagesgrid.css';
import { Thumb } from './Thumb';

const st = useStore.getState;

/* ---------- thumbnail size (remembered between sessions) ---------- */

const SIZE_KEY = 'kagiz.organiser.size';
const SIZE_MIN = 88;
const SIZE_MAX = 280;
const readSize = () => {
  try {
    const v = Number(localStorage.getItem(SIZE_KEY));
    if (v >= SIZE_MIN && v <= SIZE_MAX) return v;
  } catch {
    /* storage unavailable: use the default */
  }
  return 148;
};

/* ---------- actions on the page list ---------- */

const selectedIndexes = () => {
  const s = st();
  const sel = new Set(s.selected);
  return s.pages.map((p, i) => (sel.has(p.key) ? i : -1)).filter((i) => i >= 0);
};

const plural = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;

/** Puts a copy of every selected page right after the last selected one (annotations come along). */
function duplicatePages() {
  const s = st();
  const idx = selectedIndexes();
  if (!idx.length) return;
  const copies = idx.map((i) => ({ ...s.pages[i], key: freshKey() }));
  const keyOf = new Map(idx.map((i, n) => [s.pages[i].key, copies[n].key]));
  const marks = s.annots
    .filter((a) => keyOf.has(a.pageKey))
    .map((a) => ({ ...a, id: `${a.id}-${keyOf.get(a.pageKey)}`, pageKey: keyOf.get(a.pageKey)! }));
  const at = idx[idx.length - 1] + 1;
  s.editPages([...s.pages.slice(0, at), ...copies, ...s.pages.slice(at)], marks.length ? [...s.annots, ...marks] : undefined);
  st().select(
    copies.map((c) => c.key),
    copies[0].key,
  );
  s.notify(`Duplicated ${plural(copies.length)}`);
}

/** Reverses the order of the selected pages among themselves; the other pages stay where they are. */
function reverseSelection() {
  const s = st();
  const idx = selectedIndexes();
  if (idx.length < 2) return;
  const picked = idx.map((i) => s.pages[i]).reverse();
  const next = s.pages.slice();
  idx.forEach((slot, n) => (next[slot] = picked[n]));
  s.editPages(next);
}

async function insertBlank(where: 'before' | 'after') {
  const idx = selectedIndexes();
  const s = st();
  if (!idx.length) return;
  const at = where === 'before' ? idx[0] : idx[idx.length - 1] + 1;
  const [w, h] = pageSize(s.pages[where === 'before' ? idx[0] : idx[idx.length - 1]]);
  try {
    const refs: PageRef[] = await loadSource('Blank page.pdf', await blankPdf(w, h, 1));
    const now = st();
    now.editPages([...now.pages.slice(0, at), ...refs, ...now.pages.slice(at)]);
    st().select(
      refs.map((r) => r.key),
      refs[0].key,
    );
    now.notify('Blank page inserted');
  } catch (e) {
    console.error(e);
    st().notify('Could not insert a blank page.', 'error');
  }
}

const runCommand = (id: string) => allCommands().find((c) => c.id === id)?.run();
const hasCommand = (id: string) => allCommands().some((c) => c.id === id);

const selectWhere = (test: (p: PageRef, i: number) => boolean) => {
  const keys = st()
    .pages.filter(test)
    .map((p) => p.key);
  st().select(keys, keys[0] ?? null);
};

function selectionMenuItems(): MenuItem[] {
  const s = st();
  return [
    { heading: 'Select' },
    { label: 'All pages', shortcut: 'Ctrl+A', run: () => selectWhere(() => true) },
    { label: 'Odd pages', run: () => selectWhere((_, i) => i % 2 === 0) },
    { label: 'Even pages', run: () => selectWhere((_, i) => i % 2 === 1) },
    {
      label: 'Invert selection',
      disabled: !s.selected.length,
      run: () => {
        const sel = new Set(st().selected);
        selectWhere((p) => !sel.has(p.key));
      },
    },
  ];
}

function arrangeMenuItems(): MenuItem[] {
  const n = st().selected.length;
  return [
    { heading: 'Arrange' },
    { label: 'Move to start', icon: ArrowUpToLine, disabled: !n, run: () => st().move(st().selected, 0) },
    { label: 'Move to end', icon: ArrowDownToLine, disabled: !n, run: () => st().move(st().selected, st().pages.length) },
    { label: 'Reverse order of selection', icon: ArrowUpDown, disabled: n < 2, run: reverseSelection },
  ];
}

function toolMenuItems(): MenuItem[] {
  const tools: [string, string][] = [
    ['split.document', 'Split document…'],
    ['replace-pages.replace', 'Replace pages…'],
    ['export-images.run', 'Export pages as images…'],
    ['page-labels.number', 'Number pages…'],
  ];
  return [
    { heading: 'More tools' },
    ...tools.map(([id, label]) => ({ label, disabled: !hasCommand(id), run: () => runCommand(id) }) as MenuItem),
  ];
}

/* ---------- the screen ---------- */

interface Band {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function PagesGrid({ onInsert }: { onInsert: () => void }) {
  const pages = useStore((s) => s.pages);
  const selected = useStore((s) => s.selected);
  const [size, setSize] = useState(readSize);
  const [drop, setDrop] = useState<number | null>(null);
  const [band, setBand] = useState<Band | null>(null);
  const [focusIdx, setFocusIdx] = useState(0);
  const dragging = useRef<string[]>([]);
  const gridRef = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLDivElement | null)[]>([]);
  const lasso = useRef<{ x0: number; y0: number; base: string[]; moved: boolean; cx: number; cy: number; raf: number } | null>(null);
  const sel = useMemo(() => new Set(selected), [selected]);
  const none = selected.length === 0;
  const focus = Math.min(focusIdx, Math.max(0, pages.length - 1));
  const focusIdxRef = useRef(0);
  focusIdxRef.current = focus;

  const changeSize = (v: number) => {
    setSize(v);
    try {
      localStorage.setItem(SIZE_KEY, String(v));
    } catch {
      /* not remembered */
    }
  };

  // When pages differ in size, say how big each one is under its number.
  const labels = useMemo(
    () =>
      pages.map((p) => {
        const d = describeSize(p);
        const [w, h] = pageSize(p);
        return `${d.format ?? d.mm}${w > h + 1 ? ' landscape' : ''}`;
      }),
    [pages],
  );
  const mixed = useMemo(() => new Set(labels).size > 1, [labels]);

  const focusPage = useCallback((i: number) => {
    setFocusIdx(i);
    items.current[i]?.focus();
    items.current[i]?.scrollIntoView({ block: 'nearest' });
  }, []);

  const openPage = (i: number) => {
    st().setMode('read');
    st().goTo(i);
  };

  /* ----- keyboard ----- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      const target = e.target as HTMLElement | null;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return;
      const inGrid = !!target?.closest('.og-grid') || target === document.body;
      const s = st();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicatePages();
        return;
      }
      if (!inGrid || mod || e.altKey || !s.pages.length) return;
      const n = s.pages.length;
      const cur = Math.min(focusIdxRef.current, n - 1);
      const first = items.current[0];
      const cols = first ? Math.max(1, items.current.filter((el) => el && el.offsetTop === first.offsetTop).length) : 1;
      let to = -1;
      switch (e.key) {
        case 'ArrowRight':
          to = cur + 1;
          break;
        case 'ArrowLeft':
          to = cur - 1;
          break;
        case 'ArrowDown':
          to = cur + cols;
          break;
        case 'ArrowUp':
          to = cur - cols;
          break;
        case 'Home':
          to = 0;
          break;
        case 'End':
          to = n - 1;
          break;
        case ' ':
          e.preventDefault();
          s.clickSelect(s.pages[cur].key, { ctrl: true, shift: false });
          return;
        case 'Enter':
          e.preventDefault();
          openPage(cur);
          return;
        default:
          return;
      }
      e.preventDefault();
      to = Math.max(0, Math.min(n - 1, to));
      if (e.shiftKey) {
        if (!s.anchor) s.select([s.pages[cur].key], s.pages[cur].key);
        st().clickSelect(s.pages[to].key, { ctrl: false, shift: true });
      }
      focusPage(to);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusPage]);

  /* ----- context menus ----- */
  const pageMenu = (e: MouseEvent, i: number) => {
    e.preventDefault();
    const key = pages[i].key;
    if (!st().selected.includes(key)) st().select([key], key);
    const n = st().selected.length;
    const what = n === 1 ? 'page' : `${n} pages`;
    openMenu({ x: e.clientX, y: e.clientY }, [
      { label: 'Open in reader', icon: BookOpen, disabled: n !== 1, run: () => openPage(i) },
      'separator',
      { label: 'Rotate left', icon: RotateCcw, shortcut: 'Shift+R', run: () => st().rotate(st().selected, -90) },
      { label: 'Rotate right', icon: RotateCw, shortcut: 'R', run: () => st().rotate(st().selected, 90) },
      { label: `Duplicate ${what}`, icon: Copy, shortcut: 'Ctrl+Shift+D', run: duplicatePages },
      'separator',
      { label: 'Insert blank page before', icon: Plus, run: () => void insertBlank('before') },
      { label: 'Insert blank page after', icon: Plus, run: () => void insertBlank('after') },
      'separator',
      { label: 'Move to start', icon: ArrowUpToLine, run: () => st().move(st().selected, 0) },
      { label: 'Move to end', icon: ArrowDownToLine, run: () => st().move(st().selected, st().pages.length) },
      { label: 'Reverse order of selection', icon: ArrowUpDown, disabled: n < 2, run: reverseSelection },
      'separator',
      { label: `Extract ${what} as PDF`, icon: FileOutput, run: () => void st().extract(st().selected) },
      { label: `Delete ${what}`, icon: Trash2, danger: true, shortcut: 'Delete', run: () => st().remove(st().selected) },
    ]);
  };

  const matMenu = (e: MouseEvent) => {
    if ((e.target as HTMLElement).closest('.og-item')) return;
    e.preventDefault();
    openMenu({ x: e.clientX, y: e.clientY }, [
      ...selectionMenuItems().slice(0, 4),
      'separator',
      { label: 'Insert pages from a PDF…', icon: FilePlus2, run: onInsert },
      { label: 'Combine files…', icon: FileStack, disabled: !hasCommand('combine.files'), run: () => runCommand('combine.files') },
    ]);
  };

  const insertMenu = (anchor: Element) =>
    openMenu(anchor, [
      { label: 'Pages from a PDF…', icon: FilePlus2, run: onInsert },
      { label: 'Images as pages…', icon: ImageIcon, disabled: !hasCommand('page-insert.images'), run: () => runCommand('page-insert.images') },
      { label: 'Blank pages…', icon: Plus, disabled: !hasCommand('page-insert.blank'), run: () => runCommand('page-insert.blank') },
      { label: 'Blank page after selection', icon: Plus, disabled: none, run: () => void insertBlank('after') },
      'separator',
      { label: 'Combine several files…', icon: FileStack, disabled: !hasCommand('combine.files'), run: () => runCommand('combine.files') },
    ]);

  const moreMenu = (anchor: Element) =>
    openMenu(anchor, [...arrangeMenuItems(), 'separator', ...selectionMenuItems(), 'separator', ...toolMenuItems()], 'right');

  /* ----- drag to reorder ----- */
  const dropIndexAt = (x: number, y: number): number => {
    let best = pages.length;
    let bestD = Infinity;
    items.current.forEach((el, i) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      // a row counts as the same row when the pointer is within the item's height
      const d = Math.abs(y - cy) * 3 + Math.abs(x - cx);
      if (d < bestD) {
        bestD = d;
        best = x < cx ? i : i + 1;
      }
    });
    return best;
  };

  const onDragStart = (e: DragEvent, i: number) => {
    const p = pages[i];
    const keys = sel.has(p.key) ? selected : [p.key];
    if (!sel.has(p.key)) st().select(keys, p.key);
    dragging.current = keys;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'kagiz-pages');
    if (keys.length > 1) {
      const ghost = document.createElement('div');
      ghost.className = 'og-ghost';
      ghost.textContent = plural(keys.length);
      document.body.appendChild(ghost);
      e.dataTransfer.setDragImage(ghost, 16, 16);
      setTimeout(() => ghost.remove(), 0);
    }
  };

  /* ----- rubber band on the mat ----- */
  const bandUpdate = () => {
    const g = gridRef.current;
    const L = lasso.current;
    if (!g || !L) return;
    const r = g.getBoundingClientRect();
    const x1 = L.cx - r.left + g.scrollLeft;
    const y1 = L.cy - r.top + g.scrollTop;
    const box = { x: Math.min(L.x0, x1), y: Math.min(L.y0, y1), w: Math.abs(x1 - L.x0), h: Math.abs(y1 - L.y0) };
    setBand(box);
    const hit: string[] = [];
    items.current.forEach((el, i) => {
      if (!el) return;
      // the thumbnail area only, so a drag through the gutter does not grab neighbours
      const l = el.offsetLeft;
      const t = el.offsetTop;
      if (l < box.x + box.w && l + el.offsetWidth > box.x && t < box.y + box.h && t + el.offsetHeight > box.y) hit.push(pages[i].key);
    });
    const next = [...new Set([...L.base, ...hit])];
    const cur = st().selected;
    if (next.length !== cur.length || next.some((k, n) => k !== cur[n])) st().select(next, hit[0] ?? st().anchor);
  };

  const bandLoop = () => {
    const g = gridRef.current;
    const L = lasso.current;
    if (!g || !L) return;
    const r = g.getBoundingClientRect();
    const edge = 36;
    const dy = L.cy < r.top + edge ? -(r.top + edge - L.cy) / 2 : L.cy > r.bottom - edge ? (L.cy - (r.bottom - edge)) / 2 : 0;
    if (dy) {
      g.scrollTop += Math.max(-24, Math.min(24, dy));
      bandUpdate();
    }
    L.raf = requestAnimationFrame(bandLoop);
  };

  const onGridPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.og-item')) return;
    const g = e.currentTarget;
    const r = g.getBoundingClientRect();
    if (e.clientX > r.left + g.clientWidth || e.clientY > r.top + g.clientHeight) return; // scrollbar
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    lasso.current = {
      x0: e.clientX - r.left + g.scrollLeft,
      y0: e.clientY - r.top + g.scrollTop,
      base: additive ? [...st().selected] : [],
      moved: false,
      cx: e.clientX,
      cy: e.clientY,
      raf: 0,
    };
    try {
      g.setPointerCapture(e.pointerId);
    } catch {
      /* capture is optional */
    }
  };

  const onGridPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const L = lasso.current;
    if (!L) return;
    L.cx = e.clientX;
    L.cy = e.clientY;
    if (!L.moved) {
      const g = e.currentTarget;
      const r = g.getBoundingClientRect();
      if (Math.hypot(e.clientX - r.left + g.scrollLeft - L.x0, e.clientY - r.top + g.scrollTop - L.y0) < 5) return;
      L.moved = true;
      L.raf = requestAnimationFrame(bandLoop);
    }
    bandUpdate();
  };

  const endBand = (e: PointerEvent<HTMLDivElement>) => {
    const L = lasso.current;
    if (!L) return;
    cancelAnimationFrame(L.raf);
    if (!L.moved && !L.base.length) st().select([], null);
    lasso.current = null;
    setBand(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
  };

  useEffect(() => () => cancelAnimationFrame(lasso.current?.raf ?? 0), []);

  const count = none ? plural(pages.length) : `${selected.length} of ${pages.length} selected`;
  const box = size * 1.414;

  return (
    <section className="organiser og">
      <div className="og-bar" role="toolbar" aria-label="Page tools">
        <div className="og-sel">
          <span className="og-count" role="status">
            {count}
          </span>
          {selected.length < pages.length ? (
            <button className="og-link" onClick={() => selectWhere(() => true)}>
              Select all
            </button>
          ) : null}
          {!none && (
            <button className="og-link" onClick={() => st().select([], null)}>
              Clear
            </button>
          )}
          {none && <span className="og-hint">Click a page to select it</span>}
        </div>

        <div className="og-tools">
          <span className="og-group">
            <IconButton icon={RotateCcw} label="Rotate left (Shift+R)" disabled={none} onClick={() => st().rotate(st().selected, -90)} />
            <IconButton icon={RotateCw} label="Rotate right (R)" disabled={none} onClick={() => st().rotate(st().selected, 90)} />
          </span>
          <span className="sep" aria-hidden />
          <span className="og-group">
            <button className="btn" disabled={none} title="Duplicate (Ctrl+Shift+D)" onClick={duplicatePages}>
              <Copy size={16} aria-hidden />
              <span className="og-lbl">Duplicate</span>
            </button>
            <button className="btn btn-danger" disabled={none} title="Delete (Delete key)" onClick={() => st().remove(st().selected)}>
              <Trash2 size={16} aria-hidden />
              <span className="og-lbl">Delete</span>
            </button>
          </span>
          <span className="sep" aria-hidden />
          <span className="og-group">
            <button className="btn" title="Insert pages" aria-haspopup="menu" onClick={(e) => insertMenu(e.currentTarget)}>
              <FilePlus2 size={16} aria-hidden />
              <span className="og-lbl">Insert</span>
            </button>
            <button className="btn" disabled={none} title="Save the selected pages as a new PDF" onClick={() => void st().extract(st().selected)}>
              <FileOutput size={16} aria-hidden />
              <span className="og-lbl">Extract</span>
            </button>
            <button className="btn og-more" title="More actions" aria-haspopup="menu" aria-label="More actions" onClick={(e) => moreMenu(e.currentTarget)}>
              <MoreHorizontal size={16} aria-hidden />
              <span className="og-lbl">More</span>
            </button>
          </span>
        </div>
      </div>

      <div
        ref={gridRef}
        className="og-grid"
        role="listbox"
        aria-multiselectable="true"
        aria-label="Pages"
        style={{ ['--sz' as string]: `${size}px` }}
        onPointerDown={onGridPointerDown}
        onPointerMove={onGridPointerMove}
        onPointerUp={endBand}
        onPointerCancel={endBand}
        onContextMenu={matMenu}
        onDragOver={(e) => {
          if (!dragging.current.length) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const at = dropIndexAt(e.clientX, e.clientY);
          if (at !== drop) setDrop(at);
        }}
        onDrop={(e) => {
          if (!dragging.current.length || drop === null) return;
          e.preventDefault();
          st().move(dragging.current, drop);
          dragging.current = [];
          setDrop(null);
        }}
      >
        {pages.map((p, i) => {
          const [pw, ph] = pageSize(p);
          const w = Math.max(40, Math.min(size, Math.round((box * pw) / ph)));
          const picked = sel.has(p.key);
          return (
            <div
              key={p.key}
              ref={(el) => {
                items.current[i] = el;
              }}
              className={`og-item${picked ? ' is-picked' : ''}${drop === i ? ' drop-before' : ''}${drop === pages.length && i === pages.length - 1 ? ' drop-after' : ''}`}
              role="option"
              aria-selected={picked}
              aria-label={`Page ${i + 1}`}
              tabIndex={i === focus ? 0 : -1}
              draggable
              onFocus={() => setFocusIdx(i)}
              onClick={(e) => {
                setFocusIdx(i);
                st().clickSelect(p.key, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
              }}
              onDoubleClick={() => openPage(i)}
              onContextMenu={(e) => pageMenu(e, i)}
              onDragStart={(e) => onDragStart(e, i)}
              onDragEnd={() => {
                dragging.current = [];
                setDrop(null);
              }}
            >
              <span className="og-thumb">
                <Thumb page={p} width={w} />
              </span>
              <span className="og-num">{i + 1}</span>
              {mixed && <span className="og-dim">{labels[i]}</span>}
            </div>
          );
        })}
        {band && <div className="og-band" style={{ left: band.x, top: band.y, width: band.w, height: band.h }} />}
      </div>

      <div className="og-foot">
        <span className="og-tip">
          <ListChecks size={14} aria-hidden /> Drag pages to reorder, drag on the background to select several, right-click for more
        </span>
        <span className="og-size">
          <span className="og-size-small" aria-hidden />
          <input
            className="slider"
            type="range"
            aria-label="Thumbnail size"
            min={SIZE_MIN}
            max={SIZE_MAX}
            step={4}
            value={size}
            onChange={(e) => changeSize(e.target.valueAsNumber)}
          />
          <span className="og-size-large" aria-hidden />
        </span>
      </div>
    </section>
  );
}
