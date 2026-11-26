import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { pageSize, type PageRef, type Rot } from '../doc';
import { useStore } from '../store';
import { useView, type Layout } from '../features/view-modes/store';
import { PageView } from './PageView';
import { drawRuler } from './ruler';
import './viewer.css';

export const PT2PX = 96 / 72;
const MM2PT = 72 / 25.4;
/** vertical gap between rows of pages */
const GAP = 24;
/** gap between two facing pages */
const GAP_X = 12;
const PAD_Y = 28;
const PAD_X = 40;
// how far beyond the visible area pages are kept drawn; each extra page is a bitmap of ten megabytes or more
const OVERSCAN = 400;

interface Item {
  top: number;
  left: number;
  w: number;
  h: number;
  /** top and bottom of the row the page sits in (equal to the page's own in one-column layouts) */
  rt: number;
  rb: number;
}

/** Columns used by a layout for a document of `count` pages. */
export const columnsFor = (layout: Layout, count: number) => ((layout === 'two' || layout === 'cover') && count > 1 ? 2 : 1);

/** Rows of page indexes for a layout. */
export function rowsFor(layout: Layout, count: number): number[][] {
  const rows: number[][] = [];
  if (columnsFor(layout, count) === 1) {
    for (let i = 0; i < count; i++) rows.push([i]);
    return rows;
  }
  let i = 0;
  if (layout === 'cover') rows.push([i++]);
  while (i < count) {
    rows.push(i + 1 < count ? [i, i + 1] : [i]);
    i += 2;
  }
  return rows;
}

/** Pages as they are shown: the session's view rotation added to each page's own. */
export function useViewPages(): PageRef[] {
  const pages = useStore((s) => s.pages);
  const rot = useView((s) => s.rot);
  return useMemo(() => (rot ? pages.map((p) => ({ ...p, rot: ((p.rot + rot) % 360) as Rot })) : pages), [pages, rot]);
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLInputElement ||
  t instanceof HTMLTextAreaElement ||
  t instanceof HTMLSelectElement ||
  !!(t as HTMLElement | null)?.isContentEditable;

let spot: (() => { index: number; y: number } | null) | null = null;
/**
 * The page in view and how far down it the window starts, in points of the page as
 * shown (view rotation included). Used to remember "this place" (bookmarks).
 */
export const currentSpot = () => spot?.() ?? null;

export function Viewer() {
  const pages = useViewPages();
  const zoom = useStore((s) => s.zoom);
  const fit = useStore((s) => s.fit);
  const nav = useStore((s) => s.nav);
  const hits = useStore((s) => s.hits);
  const activeHit = useStore((s) => s.activeHit);
  const current = useStore((s) => s.current);
  const rulers = useStore((s) => s.rulers);
  const tool = useStore((s) => s.tool);
  const mode = useView((s) => s.layout);
  const night = useView((s) => s.night);
  const rot = useView((s) => s.rot);
  const spacePan = useView((s) => s.spacePan);

  const scroller = useRef<HTMLDivElement>(null);
  const rulerH = useRef<HTMLCanvasElement>(null);
  const rulerV = useRef<HTMLCanvasElement>(null);
  const cursor = useRef<{ x: number; y: number } | null>(null);
  const anchor = useRef({ i: 0, frac: 0, xr: 0.5 });
  const frame = useRef(0);
  /** After "go to page", that page stays current until the user scrolls. */
  const navLock = useRef<{ page: number; top: number; y?: number } | null>(null);
  /** One page at a time: after turning back, show the end of the previous page. */
  const toBottom = useRef(false);

  const [box, setBox] = useState({ w: 0, h: 0 });
  const [range, setRange] = useState<[number, number]>([0, 0]);
  const [panning, setPanning] = useState(false);

  const scale = zoom * PT2PX;
  const single = mode === 'page';
  const shown = single ? current : -1;

  const layout = useMemo(() => {
    const cols = columnsFor(mode, pages.length);
    let colW = 0;
    const sizes = pages.map((p) => {
      const [w, h] = pageSize(p);
      colW = Math.max(colW, w * scale);
      return [w * scale, h * scale];
    });
    const width = Math.max(box.w, Math.ceil(cols * colW + (cols - 1) * GAP_X + PAD_X * 2 - 0.5));
    const centre = width / 2;
    const items: Item[] = sizes.map(([w, h]) => ({ top: PAD_Y, left: Math.round((width - w) / 2), w, h, rt: PAD_Y, rb: PAD_Y + h }));

    if (single) {
      // Every page sits at the top; only the current one is mounted.
      const it = items[Math.min(shown, items.length - 1)];
      return { items, width, height: it ? it.h + PAD_Y * 2 : 0 };
    }

    let y = PAD_Y;
    for (const row of rowsFor(mode, pages.length)) {
      const rh = Math.max(...row.map((i) => items[i].h));
      row.forEach((i, k) => {
        const it = items[i];
        it.top = y + (rh - it.h) / 2;
        it.rt = y;
        it.rb = y + rh;
        if (cols === 2) {
          // facing pages meet at the spine in the middle; a lone cover page sits on the right
          const right = row.length === 2 ? k === 1 : mode === 'cover' && i === 0;
          it.left = Math.round(right ? centre + GAP_X / 2 : centre - GAP_X / 2 - it.w);
        }
      });
      y += rh + GAP;
    }
    return { items, width, height: Math.max(0, y - GAP + PAD_Y) };
  }, [pages, scale, box.w, mode, single, shown]);

  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const stateRef = useRef({ scale, current, single });
  stateRef.current = { scale, current, single };

  const paintRulers = useCallback(() => {
    const el = scroller.current;
    const { items } = layoutRef.current;
    const { scale: sc, current: cur } = stateRef.current;
    const it = items[Math.min(cur, items.length - 1)];
    if (!el || !rulerH.current || !rulerV.current) return;
    const pxPerMm = sc * MM2PT;
    drawRuler(rulerH.current, {
      horizontal: true,
      origin: it ? it.left - el.scrollLeft : 0,
      span: it ? it.w : 0,
      pxPerMm,
      cursor: cursor.current ? cursor.current.x : null,
    });
    drawRuler(rulerV.current, {
      horizontal: false,
      origin: it ? it.top - el.scrollTop : 0,
      span: it ? it.h : 0,
      pxPerMm,
      cursor: cursor.current ? cursor.current.y : null,
    });
  }, []);

  /** Works out the visible range, the current page and the zoom anchor. */
  const measure = useCallback(() => {
    const el = scroller.current;
    const { items, width } = layoutRef.current;
    if (!el || !items.length) return;
    const top = el.scrollTop;
    const mid = top + el.clientHeight / 2;
    const xr = (el.scrollLeft + el.clientWidth / 2) / width;

    if (stateRef.current.single) {
      const cur = Math.min(stateRef.current.current, items.length - 1);
      setRange((r) => (r[0] === cur && r[1] === cur ? r : [cur, cur]));
      anchor.current = { i: cur, frac: (mid - items[cur].top) / items[cur].h, xr };
      paintRulers();
      return;
    }

    const bottom = top + el.clientHeight;
    const focus = top + el.clientHeight * 0.35;
    let a = -1;
    let b = -1;
    let cur = items.length - 1;
    let curFound = false;
    let mi = items.length - 1;
    let miFound = false;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const end = it.top + it.h;
      if (end >= top - OVERSCAN && it.top <= bottom + OVERSCAN) {
        if (a < 0) a = i;
        b = i;
      }
      if (!curFound && it.rb + GAP / 2 > focus) {
        cur = i;
        curFound = true;
      }
      if (!miFound && end + GAP / 2 > mid) {
        mi = i;
        miFound = true;
      }
      if (it.rt > bottom + OVERSCAN) break;
    }
    if (a < 0) a = b = cur;
    setRange((r) => (r[0] === a && r[1] === b ? r : [a, b]));
    anchor.current = { i: mi, frac: (mid - items[mi].top) / items[mi].h, xr };
    const lock = navLock.current;
    if (lock && lock.page < items.length) cur = lock.page;
    useStore.getState().setCurrent(cur);
    stateRef.current.current = cur;
    paintRulers();
  }, [paintRulers]);

  const onScroll = () => {
    const el = scroller.current;
    // a scroll the user made releases the page picked by "go to page"
    if (el && navLock.current && Math.abs(el.scrollTop - navLock.current.top) > 2) navLock.current = null;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(measure);
  };

  useEffect(() => {
    spot = () => {
      const el = scroller.current;
      const { items } = layoutRef.current;
      const { current: cur, scale: sc } = stateRef.current;
      const it = items[cur];
      if (!el || !it) return null;
      return { index: cur, y: Math.max(0, (el.scrollTop - it.top) / sc) };
    };
    return () => {
      spot = null;
    };
  }, []);

  // Track the viewport size
  useLayoutEffect(() => {
    const el = scroller.current!;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // "Fit" modes use the widest / tallest page so the zoom does not jump while scrolling.
  useEffect(() => {
    if (!fit || !box.w || !pages.length) return;
    let maxW = 0;
    let maxH = 0;
    for (const p of pages) {
      const [w, h] = pageSize(p);
      maxW = Math.max(maxW, w);
      maxH = Math.max(maxH, h);
    }
    const cols = columnsFor(mode, pages.length);
    let z = (box.w - PAD_X * 2 - (cols - 1) * GAP_X) / (cols * maxW * PT2PX);
    if (fit === 'page') z = Math.min(z, (box.h - PAD_Y * 2) / (maxH * PT2PX));
    if (z > 0 && Math.abs(z - zoom) > 0.002) useStore.getState().setZoom(z, fit);
  }, [fit, box.w, box.h, pages, zoom, mode]);

  // Keep the same spot in view when the scale, the layout or the view rotation changes.
  const lastView = useRef(`${scale}|${mode}|${rot}`);
  useLayoutEffect(() => {
    const el = scroller.current!;
    const { items, width } = layout;
    const key = `${scale}|${mode}|${rot}`;
    if (lastView.current !== key && items.length) {
      const a = anchor.current;
      const lock = navLock.current;
      if (lock && items[lock.page]) {
        // still where "go to page" put us (the fit zoom often settles right after): stay on that spot
        el.scrollTop = navTop(items[lock.page], lock.y, el.clientHeight);
      } else {
        const it = items[Math.min(single ? current : a.i, items.length - 1)];
        el.scrollTop = it.top + a.frac * it.h - el.clientHeight / 2;
      }
      el.scrollLeft = a.xr * width - el.clientWidth / 2;
      lastView.current = key;
      if (lock) lock.top = el.scrollTop;
    }
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, scale, measure]);

  // "Go to page" command
  useLayoutEffect(() => {
    const el = scroller.current!;
    const it = layoutRef.current.items[nav.page];
    if (!it) return;
    if (toBottom.current) {
      toBottom.current = false;
      el.scrollTop = el.scrollHeight;
    } else {
      el.scrollTop = navTop(it, nav.y, el.clientHeight);
    }
    navLock.current = { page: nav.page, top: el.scrollTop, y: nav.y };
    stateRef.current.current = nav.page;
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav.n]);

  /** Scroll position for "go to page": the row's top, or a spot `y` points down the page placed 30% down the window. */
  function navTop(it: Item, y: number | undefined, viewH: number) {
    return y === undefined ? it.rt - PAD_Y / 2 : it.top + y * stateRef.current.scale - viewH * 0.3;
  }

  /** Next / previous page, or row of pages in the two-page layouts. */
  const step = useCallback(
    (dir: 1 | -1, atEnd = false) => {
      const s = useStore.getState();
      const n = s.pages.length;
      if (!n) return;
      const rows = rowsFor(mode, n);
      const r = rows.findIndex((row) => row.includes(s.current));
      const next = rows[r + dir];
      if (!next) return;
      if (atEnd && dir < 0) toBottom.current = true;
      s.goTo(next[0]);
    },
    [mode],
  );

  // Ctrl + wheel zooms; in "one page at a time" the wheel turns the page at either end.
  useEffect(() => {
    const el = scroller.current!;
    let lastTurn = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const s = useStore.getState();
        s.setZoom(s.zoom * Math.exp(-e.deltaY * 0.0018));
        return;
      }
      if (!stateRef.current.single || !e.deltaY) return;
      const atTop = el.scrollTop <= 1;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      if ((e.deltaY > 0 && atBottom) || (e.deltaY < 0 && atTop)) {
        e.preventDefault();
        if (e.timeStamp - lastTurn < 400) return;
        lastTurn = e.timeStamp;
        step(e.deltaY > 0 ? 1 : -1, true);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [step]);

  // Keyboard: Home / End, arrows between pages, Space held = hand tool.
  useEffect(() => {
    const ours = (e: KeyboardEvent) => {
      const s = useStore.getState();
      if (!s.pages.length || s.mode !== 'read' || useView.getState().presenting) return false;
      if (document.querySelector('dialog[open]') || isTyping(e.target)) return false;
      const t = e.target as HTMLElement | null;
      return !t || t === document.body || !!t.closest?.('.mat');
    };
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !ours(e)) return;
      const el = scroller.current;
      if (!el) return;
      const s = useStore.getState();
      const atTop = el.scrollTop <= 1;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      const wide = el.scrollWidth > el.clientWidth + 1;
      switch (e.key) {
        case ' ':
          e.preventDefault();
          useView.getState().setSpacePan(true);
          return;
        case 'Home':
          e.preventDefault();
          s.goTo(0);
          return;
        case 'End':
          e.preventDefault();
          s.goTo(s.pages.length - 1);
          return;
        case 'ArrowRight':
        case 'ArrowLeft':
          if (wide || s.selAnnot) return;
          e.preventDefault();
          step(e.key === 'ArrowRight' ? 1 : -1);
          return;
        case 'PageDown':
          if (single && atBottom) {
            e.preventDefault();
            step(1);
          }
          return;
        case 'PageUp':
          if (single && atTop) {
            e.preventDefault();
            step(-1, true);
          }
          return;
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === ' ') useView.getState().setSpacePan(false);
    };
    const blur = () => useView.getState().setSpacePan(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [single, step]);

  // Panning: hand tool or Space with the left button, the middle button always.
  const handOn = tool === 'hand' || spacePan;
  const handRef = useRef(handOn);
  handRef.current = handOn;
  useEffect(() => {
    const el = scroller.current!;
    let drag: { id: number; x: number; y: number; sl: number; st: number } | null = null;
    const down = (e: PointerEvent) => {
      if (!(e.button === 1 || (e.button === 0 && handRef.current))) return;
      e.preventDefault();
      e.stopPropagation();
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop };
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* pointer already gone */
      }
      el.focus({ preventScroll: true });
      setPanning(true);
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      el.scrollLeft = drag.sl - (e.clientX - drag.x);
      el.scrollTop = drag.st - (e.clientY - drag.y);
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      setPanning(false);
    };
    // the middle button must not start the browser's autoscroll, nor the left one select text
    const mouse = (e: MouseEvent) => {
      if (e.button === 1 || (e.button === 0 && handRef.current)) e.preventDefault();
    };
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('mousedown', mouse, true);
    el.addEventListener('auxclick', mouse, true);
    return () => {
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('mousedown', mouse, true);
      el.removeEventListener('auxclick', mouse, true);
    };
  }, []);

  // Rulers are optional (View > Show or hide rulers); draw them as soon as they appear.
  useEffect(() => {
    if (rulers) paintRulers();
  }, [rulers, paintRulers]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', paintRulers);
    return () => mq.removeEventListener('change', paintRulers);
  }, [paintRulers]);

  const hitsByPage = useMemo(() => {
    const m = new Map<string, number[][]>();
    for (const h of hits) m.set(h.pageKey, [...(m.get(h.pageKey) ?? []), ...h.quads]);
    return m;
  }, [hits]);
  const active = hits[activeHit];

  const first = layout.items[single ? Math.min(current, layout.items.length - 1) : 0];
  const cm = scale * MM2PT * 10;

  return (
    <div className={`viewer${night ? ' is-night' : ''}`}>
      {rulers && (
        <>
          <div className="ruler-corner" aria-hidden>
            mm
          </div>
          <canvas className="ruler ruler-h" ref={rulerH} aria-hidden />
          <canvas className="ruler ruler-v" ref={rulerV} aria-hidden />
        </>
      )}
      <div
        className={`mat${handOn ? ' is-hand' : ''}${panning ? ' is-panning' : ''}`}
        ref={scroller}
        onScroll={onScroll}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          cursor.current = { x: e.clientX - r.left, y: e.clientY - r.top };
          paintRulers();
        }}
        onMouseLeave={() => {
          cursor.current = null;
          paintRulers();
        }}
        tabIndex={0}
        style={{ overflowX: layout.width > box.w ? 'auto' : 'hidden' }}
      >
        <div
          className="mat-sheet"
          style={{
            width: layout.width,
            height: layout.height,
            backgroundImage: rulers ? undefined : 'none',
            backgroundSize: `${cm}px ${cm}px`,
            backgroundPosition: first ? `${first.left}px ${first.top}px` : undefined,
          }}
        >
          {pages.slice(range[0], range[1] + 1).map((p, k) => {
            const i = range[0] + k;
            const it = layout.items[i];
            if (!it) return null;
            return (
              <PageView
                key={p.key}
                page={p}
                index={i}
                scale={scale}
                style={{ top: it.top, left: it.left, width: it.w, height: it.h }}
                quads={hitsByPage.get(p.key) ?? null}
                activeQuads={active && active.pageKey === p.key ? active.quads : null}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
