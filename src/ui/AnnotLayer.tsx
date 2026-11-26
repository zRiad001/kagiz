import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { PDFPageProxy } from 'pdfjs-dist';
import {
  arrowHead,
  bindStore,
  bounds,
  calloutJoint,
  cloudPath,
  commitEditing,
  dragHandle,
  frameOf,
  fromFrame,
  handlesOf,
  headSize,
  isClicked,
  isDrawing,
  isMarkup,
  isMovable,
  isPlaced,
  LINE_AT,
  makeExcerpt,
  newId,
  NOTE_SIZE,
  patchEditing,
  pointsOf,
  replaceAnnot,
  segDist,
  startEditing,
  styled,
  translate,
  ui,
  useAnnotUi,
  boxAt,
  COLORS,
  type Annot,
  type AnnotKind,
  type Art,
  type Placing,
  type StampImage,
} from '../annot';
import type { PageRef } from '../doc';
import { NOTE_ICON } from '../engine/annotWrite';
import { FONT_FAMILY, fitText, PAD, textLines, useFont } from '../engine/fonts';
import { useStore } from '../store';
import './annot.css';

bindStore(useStore);

type Viewport = ReturnType<PDFPageProxy['getViewport']>;

interface Draft {
  kind: AnnotKind;
  /** view pixels, relative to the page */
  pts: number[];
}

interface Gesture {
  id: string;
  /** 'move' or the key of the handle being dragged */
  what: string;
  start: number[];
  cur: number[];
  orig: Annot;
  /** Shift held: an image corner changes the proportions */
  free?: boolean;
}

/** Object URLs of pictures, made once per image. */
const urls = new WeakMap<Uint8Array, string>();
export function imageUrl(img: StampImage): string {
  let u = urls.get(img.bytes);
  if (!u) {
    u = URL.createObjectURL(new Blob([img.bytes as BlobPart], { type: img.type === 'png' ? 'image/png' : 'image/jpeg' }));
    urls.set(img.bytes, u);
  }
  return u;
}

/** Vector artwork filling its box (y up inside, like the PDF); `fit` keeps its proportions instead of stretching. */
export function ArtView({ art, fit }: { art: Art; fit?: boolean }) {
  return (
    <svg viewBox={`0 0 ${art.w} ${art.h}`} width="100%" height="100%" preserveAspectRatio={fit ? 'xMidYMid meet' : 'none'} aria-hidden>
      <g transform={`matrix(1 0 0 -1 0 ${art.h})`}>
        {art.paths.map((p, i) => (
          <path
            key={i}
            d={p.d}
            fill={p.fill ?? 'none'}
            stroke={p.stroke ?? 'none'}
            strokeWidth={p.stroke ? (p.width ?? 1) : undefined}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </g>
    </svg>
  );
}

/** A press that moved this far (view px) sets the size of what is placed; less is a click. */
const isSizingDrag = (p: number[]) => Math.max(Math.abs(p[2] - p[0]), Math.abs(p[3] - p[1])) > 14;

/** Today's date as the quick mark writes it. */
export const todayText = () => new Date().toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' });

/** Joins the per-glyph boxes of a selection into one box per text line. */
function mergeLines(rects: { l: number; t: number; r: number; b: number }[]) {
  const sorted = [...rects].sort((a, b) => a.t - b.t || a.l - b.l);
  const lines: { l: number; t: number; r: number; b: number }[] = [];
  for (const r of sorted) {
    const last = lines.find((ln) => {
      const overlap = Math.min(ln.b, r.b) - Math.max(ln.t, r.t);
      return overlap > 0.5 * Math.min(ln.b - ln.t, r.b - r.t);
    });
    if (last) {
      last.l = Math.min(last.l, r.l);
      last.r = Math.max(last.r, r.r);
      last.t = Math.min(last.t, r.t);
      last.b = Math.max(last.b, r.b);
    } else {
      lines.push({ ...r });
    }
  }
  return lines;
}

const capture = (e: ReactPointerEvent) => {
  try {
    (e.target as Element).setPointerCapture(e.pointerId);
  } catch {
    /* the element may already be gone */
  }
};

/** Last click of a polygon being drawn, to tell a double-click. */
let lastClick = { t: 0, x: 0, y: 0 };
/** Time and annotation of the last arrow-key nudge, to fold a burst into one undo step. */
let lastNudge = { t: 0, id: '' };

export function AnnotLayer({ page, unit, scale }: { page: PageRef; unit: Viewport; scale: number }) {
  const all = useStore((s) => s.annots);
  const tool = useStore((s) => s.tool);
  const selected = useStore((s) => s.selAnnot);
  const editing = useAnnotUi((s) => s.editing);
  useFont((s) => s.ready); // measure again once the font has loaded
  const svg = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [hover, setHover] = useState<number[] | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [erased, setErased] = useState<Set<string> | null>(null);
  /** where the cursor is while something waits to be placed (view px) */
  const [ghost, setGhost] = useState<number[] | null>(null);
  const placing = useAnnotUi((s) => s.placing);

  const viewRot = unit.rotation;
  const toView = (x: number, y: number): [number, number] => {
    const [vx, vy] = unit.convertToViewportPoint(x, y);
    return [vx * scale, vy * scale];
  };
  const toPdf = (px: number, py: number) => unit.convertToPdfPoint(px / scale, py / scale) as number[];

  // A tool change drops anything half drawn.
  useEffect(() => {
    setDraft(null);
    setHover(null);
    setGhost(null);
  }, [tool]);

  // Text markup: with a markup tool active, the part of the text selection that
  // lies on this page becomes an annotation.
  useEffect(() => {
    if (!isMarkup(tool)) return;
    const apply = () => {
      const sel = window.getSelection();
      const host = svg.current;
      const layer = host?.parentElement?.querySelector('.textLayer');
      if (!sel || sel.isCollapsed || !sel.rangeCount || !host || !layer) return;
      const range = sel.getRangeAt(0);
      if (!range.intersectsNode(layer)) return;
      const box = host.getBoundingClientRect();
      const rects: { l: number; t: number; r: number; b: number }[] = [];
      // the marked words, for the comments list
      const words: string[] = [];
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!range.intersectsNode(node)) continue;
        const part = document.createRange();
        part.selectNodeContents(node);
        if (node === range.startContainer) part.setStart(node, range.startOffset);
        if (node === range.endContainer) part.setEnd(node, range.endOffset);
        words.push(part.toString());
        for (const cr of part.getClientRects()) {
          if (cr.width > 0.5 && cr.height > 0.5) {
            rects.push({ l: cr.left - box.left, t: cr.top - box.top, r: cr.right - box.left, b: cr.bottom - box.top });
          }
        }
      }
      if (!rects.length) return;
      const s = useStore.getState();
      const kind = tool as AnnotKind;
      const excerpt = makeExcerpt(words.join(' '));
      s.addAnnot({
        id: newId(),
        pageKey: page.key,
        kind,
        ...styled(kind),
        width: 1,
        quads: mergeLines(rects).map((r) => [...toPdf(r.l, r.b), ...toPdf(r.r, r.b), ...toPdf(r.r, r.t), ...toPdf(r.l, r.t)]),
        ...(excerpt ? { excerpt } : {}),
      });
      setTimeout(() => window.getSelection()?.removeAllRanges(), 0);
    };
    // Text that was already selected when the tool was picked gets marked straight away.
    apply();
    // The browser settles the selection after pointerup, so look at it one tick later.
    const onUp = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.('.mat')) setTimeout(apply, 0);
    };
    document.addEventListener('pointerup', onUp);
    return () => document.removeEventListener('pointerup', onUp);
    // toPdf depends only on unit and scale
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, page.key, unit, scale]);

  const mine = all.filter((a) => a.pageKey === page.key);
  const selAnnot = mine.find((a) => a.id === selected);

  // Arrow keys nudge the selected annotation (Shift: ten times as far). A burst of
  // presses is one undo step.
  useEffect(() => {
    if (!selAnnot || tool !== 'select' || !isMovable(selAnnot)) return;
    const onKey = (e: KeyboardEvent) => {
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!dir || e.ctrlKey || e.metaKey || e.altKey || ui().editing) return;
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      // one point on screen, in the direction the user sees
      const [ax, ay] = toPdf(0, 0);
      const [bx, by] = toPdf(dir[0] * step * scale, dir[1] * step * scale);
      const s = useStore.getState();
      const cur = s.annots.find((a) => a.id === selAnnot.id);
      if (!cur) return;
      const next = translate(cur, bx - ax, by - ay);
      const now = Date.now();
      const annots = s.annots.map((a) => (a.id === cur.id ? next : a));
      if (now - lastNudge.t < 800 && lastNudge.id === cur.id) useStore.setState({ annots, dirty: true });
      else s.editPages(s.pages, annots);
      lastNudge = { t: now, id: cur.id };
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selAnnot?.id, tool, unit, scale]);

  // Polygon and polyline: Enter finishes, Backspace takes the last point back.
  useEffect(() => {
    if (!draft || !isClicked(draft.kind)) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finishPoly(draft);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setDraft(draft.pts.length > 2 ? { ...draft, pts: draft.pts.slice(0, -2) } : null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const local = (e: { clientX: number; clientY: number }) => {
    const box = svg.current!.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };

  const add = (a: Annot) => {
    const s = useStore.getState();
    s.addAnnot(a);
  };

  function finishPoly(d: Draft) {
    const p = d.pts;
    setDraft(null);
    setHover(null);
    const need = d.kind === 'polygon' ? 6 : 4;
    if (p.length < need) return;
    const pts: number[] = [];
    for (let i = 0; i < p.length; i += 2) pts.push(...toPdf(p[i], p[i + 1]));
    add({ id: newId(), pageKey: page.key, kind: d.kind, ...styled(d.kind), pts });
  }

  /** Starts a new text box, callout or note at a click (view px). */
  function place(kind: AnnotKind, x: number, y: number) {
    const st = styled(kind);
    const base = { id: newId(), pageKey: page.key, kind, ...st, rot: viewRot, text: '' };
    if (kind === 'note') {
      const [ax, ay] = toPdf(x - (NOTE_SIZE / 2) * scale, y - (NOTE_SIZE / 2) * scale);
      startEditing({ ...base, box: boxAt(ax, ay, NOTE_SIZE, NOTE_SIZE, viewRot) }, true);
      return;
    }
    const lh = textLines({ ...base, box: [0, 0, 1, 1] }).lh;
    if (kind === 'text') {
      const [ax, ay] = toPdf(x - PAD * scale, y - (PAD + lh / 2) * scale);
      startEditing(fitText({ ...base, box: boxAt(ax, ay, 1, 1, viewRot) }), true);
      return;
    }
    // callout: the click is the arrow tip, the box sits above and to the right
    const up = y > 70 * scale ? -(48 + lh) * scale : 30 * scale;
    const [ax, ay] = toPdf(x + 36 * scale, y + up);
    startEditing(fitText({ ...base, box: boxAt(ax, ay, 1, 1, viewRot), pts: toPdf(x, y) }), true);
  }

  /** Font size, in points, of the text closest to (view px) on this page; null when there is none near. */
  function nearbyTextSize(x: number, y: number): number | null {
    const host = svg.current;
    const layer = host?.parentElement?.querySelector('.textLayer');
    if (!host || !layer) return null;
    const box = host.getBoundingClientRect();
    const cx = box.left + x;
    const cy = box.top + y;
    const sideways = viewRot % 180 !== 0;
    let best: { d: number; size: number } | null = null;
    for (const span of layer.querySelectorAll('span')) {
      if (!span.textContent?.trim() || span.children.length) continue;
      const r = span.getBoundingClientRect();
      const across = sideways ? r.width : r.height;
      if (across < 1 || r.width < 1 || r.height < 1) continue;
      const dx = Math.max(r.left - cx, 0, cx - r.right);
      const dy = Math.max(r.top - cy, 0, cy - r.bottom);
      const d = Math.hypot(dx, dy);
      if (!best || d < best.d) best = { d, size: across / scale };
    }
    if (!best || best.d > 90) return null;
    return Math.min(36, Math.max(5, best.size));
  }

  /** Puts down what waits to be placed: `pts` = where the press started and ended (view px). */
  function finishPlacing(p: Placing, pts: number[]) {
    const [sx, sy, ex, ey] = pts;
    const s = useStore.getState();
    const pageW = unit.width * scale;
    const pageH = unit.height * scale;
    const id = newId();
    if (p.mark === 'date') {
      const size = Math.round((nearbyTextSize(sx, sy) ?? 11) * 2) / 2;
      const base: Annot = { id, pageKey: page.key, kind: 'text', ...styled('text'), color: COLORS[5], width: 0, fill: null, size, rot: viewRot, text: todayText() };
      const lh = textLines({ ...base, box: [0, 0, 1, 1] }).lh;
      const [ax, ay] = toPdf(sx - PAD * scale, sy - (PAD + lh / 2) * scale);
      s.addAnnot(fitText({ ...base, box: boxAt(ax, ay, 1, 1, viewRot) }));
    } else {
      let w: number;
      let h: number;
      let left: number;
      let top: number;
      const ratio = p.size[0] / p.size[1];
      if (p.mark) {
        // a tick or cross a little taller than the text next to it, a dot smaller
        const size = (nearbyTextSize(sx, sy) ?? 11) * (p.mark === 'dot' ? 0.6 : 1.25);
        w = size * ratio * scale;
        h = size * scale;
        left = sx - w / 2;
        top = sy - h / 2;
      } else if (isSizingDrag(pts)) {
        // dragged: the drag sets the width, the proportions stay
        w = Math.max(Math.abs(ex - sx), Math.abs(ey - sy) * ratio);
        h = w / ratio;
        left = ex >= sx ? sx : sx - w;
        top = ey >= sy ? sy : sy - h;
      } else {
        w = p.size[0] * scale;
        h = p.size[1] * scale;
        // never larger than the page
        const fit = Math.min(1, (pageW * 0.9) / w, (pageH * 0.9) / h);
        w *= fit;
        h *= fit;
        left = sx - w / 2;
        top = sy - h / 2;
      }
      // keep it on the page
      left = Math.max(0, Math.min(left, pageW - w));
      top = Math.max(0, Math.min(top, pageH - h));
      const box = bounds([...toPdf(left, top), ...toPdf(left + w, top + h)]);
      const st = styled('stamp');
      s.addAnnot({
        id,
        pageKey: page.key,
        kind: 'stamp',
        color: COLORS[5],
        width: 0,
        ...(st.opacity !== undefined && st.opacity < 1 ? { opacity: st.opacity } : {}),
        box,
        rot: viewRot,
        label: p.label,
        ...(p.image ? { image: p.image } : {}),
        ...(p.art ? { art: p.art } : {}),
      });
    }
    if (!p.repeat) {
      s.setTool('select');
      s.selectAnnot(id);
    }
  }

  /** Pen strokes under the eraser at (view px). */
  function eraseAt(x: number, y: number, hits: Set<string>) {
    const [ux, uy] = toPdf(x, y);
    const r = 7 / scale;
    let changed = false;
    for (const a of mine) {
      if (a.kind !== 'ink') continue;
      a.paths?.forEach((p, i) => {
        const key = `${a.id}:${i}`;
        if (hits.has(key)) return;
        const reach = r + a.width / 2;
        let hit = p.length === 2 && Math.hypot(p[0] - ux, p[1] - uy) <= reach;
        for (let j = 2; !hit && j + 1 < p.length; j += 2) hit = segDist(ux, uy, p[j - 2], p[j - 1], p[j], p[j + 1]) <= reach;
        if (hit) {
          hits.add(key);
          changed = true;
        }
      });
    }
    return changed;
  }

  const placingNow = tool === 'stamp' ? placing : null;
  const drawing = isDrawing(tool) || isClicked(tool) || isPlaced(tool) || tool === 'eraser' || !!placingNow;

  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!drawing || e.button !== 0) return;
    e.preventDefault();
    if (ui().editing) {
      // a click away from the text being typed finishes it, and does nothing else
      commitEditing();
      return;
    }
    const [x, y] = local(e);
    if (placingNow) {
      capture(e);
      setDraft({ kind: 'stamp', pts: [x, y, x, y] });
      return;
    }
    if (isPlaced(tool)) {
      place(tool as AnnotKind, x, y);
      return;
    }
    if (isClicked(tool)) {
      const now = Date.now();
      const dbl = now - lastClick.t < 400 && Math.hypot(x - lastClick.x, y - lastClick.y) < 6;
      lastClick = { t: now, x, y };
      if (!draft) setDraft({ kind: tool as AnnotKind, pts: [x, y] });
      else if (dbl) finishPoly(draft);
      else setDraft({ ...draft, pts: [...draft.pts, x, y] });
      return;
    }
    capture(e);
    if (tool === 'eraser') {
      const hits = new Set<string>();
      eraseAt(x, y, hits);
      setErased(hits);
      return;
    }
    setDraft({ kind: tool as AnnotKind, pts: tool === 'ink' ? [x, y] : [x, y, x, y] });
  };

  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (gesture) return;
    const [x, y] = local(e);
    if (placingNow) {
      setGhost([x, y]);
      if (draft?.kind === 'stamp') setDraft({ kind: 'stamp', pts: [draft.pts[0], draft.pts[1], x, y] });
      return;
    }
    if (erased) {
      const next = new Set(erased);
      if (eraseAt(x, y, next)) setErased(next);
      return;
    }
    if (isClicked(tool)) {
      setHover([x, y]);
      return;
    }
    if (!draft) return;
    if (draft.kind === 'ink') {
      const p = draft.pts;
      if (Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) < 1.5) return;
      setDraft({ kind: 'ink', pts: [...p, x, y] });
    } else {
      setDraft({ kind: draft.kind, pts: [draft.pts[0], draft.pts[1], x, y] });
    }
  };

  const onUp = () => {
    if (erased) {
      const hits = erased;
      setErased(null);
      if (!hits.size) return;
      const s = useStore.getState();
      const next: Annot[] = [];
      for (const a of s.annots) {
        if (a.kind !== 'ink' || a.pageKey !== page.key) {
          next.push(a);
          continue;
        }
        const left = (a.paths ?? []).filter((_, i) => !hits.has(`${a.id}:${i}`));
        if (left.length) next.push(left.length === a.paths?.length ? a : { ...a, paths: left });
      }
      s.editPages(s.pages, next);
      return;
    }
    if (!draft || isClicked(draft.kind)) return;
    setDraft(null);
    if (draft.kind === 'stamp') {
      const p = ui().placing;
      if (p && tool === 'stamp') finishPlacing(p, draft.pts);
      return;
    }
    const kind = draft.kind;
    const base = { id: newId(), pageKey: page.key, kind, ...styled(kind) };
    const p = draft.pts;
    if (kind === 'ink') {
      const path: number[] = [];
      for (let i = 0; i < p.length; i += 2) path.push(...toPdf(p[i], p[i + 1]));
      add({ ...base, paths: [path] });
    } else if (Math.hypot(p[2] - p[0], p[3] - p[1]) >= 4) {
      add({ ...base, pts: [...toPdf(p[0], p[1]), ...toPdf(p[2], p[3])] });
    }
  };

  /* ---------- select tool: pick, move, resize ---------- */

  const grab = (a: Annot) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const ed = ui().editing;
    if (ed?.annot.id === a.id) return; // clicks inside the text being typed stay there
    if (ed) {
      // a click while a note or text box is open only closes it
      e.stopPropagation();
      e.preventDefault();
      commitEditing();
      return;
    }
    if (tool === 'select') {
      e.stopPropagation();
      e.preventDefault();
      if (ed) commitEditing();
      useStore.getState().selectAnnot(a.id);
      if (!isMovable(a)) return;
      capture(e);
      const p = local(e);
      setGesture({ id: a.id, what: 'move', start: p, cur: p, orig: a });
    } else if ((tool === 'text' || tool === 'callout') && (a.kind === 'text' || a.kind === 'callout')) {
      e.stopPropagation();
      e.preventDefault();
      startEditing(a, false);
    } else if (tool === 'note' && a.kind === 'note') {
      e.stopPropagation();
      e.preventDefault();
      startEditing(a, false);
    }
  };

  const grabHandle = (a: Annot, key: string) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (ui().editing) commitEditing();
    capture(e);
    const p = local(e);
    setGesture({ id: a.id, what: key, start: p, cur: p, orig: a });
  };

  const preview = (g: Gesture): Annot => {
    if (g.what === 'move') {
      const [ax, ay] = toPdf(g.start[0], g.start[1]);
      const [bx, by] = toPdf(g.cur[0], g.cur[1]);
      return translate(g.orig, bx - ax, by - ay);
    }
    const [ux, uy] = toPdf(g.cur[0], g.cur[1]);
    return dragHandle(g.orig, g.what, ux, uy, g.free);
  };

  const onGestureMove = (e: ReactPointerEvent) => {
    if (!gesture) return;
    setGesture({ ...gesture, cur: local(e), free: e.shiftKey });
  };
  const onGestureUp = () => {
    if (!gesture) return;
    const g = gesture;
    setGesture(null);
    if (Math.hypot(g.cur[0] - g.start[0], g.cur[1] - g.start[1]) < 2) return;
    replaceAnnot(preview(g));
  };

  const editOnDouble = (a: Annot) => () => {
    if (tool === 'select' && (a.kind === 'text' || a.kind === 'callout' || a.kind === 'note')) startEditing(a, false);
  };

  /* ---------- drawing ---------- */

  const viewPts = (pts: number[]) => {
    const out: number[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) out.push(...toView(pts[i], pts[i + 1]));
    return out;
  };

  const quadBox = (q: number[]) => {
    const v = viewPts(q);
    const xs = [v[0], v[2], v[4], v[6]];
    const ys = [v[1], v[3], v[5], v[7]];
    return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
  };

  /** SVG path data of a shape, from points in view pixels. */
  const shapePath = (kind: AnnotKind, v: number[], w: number): { d: string; closed: boolean } => {
    const P = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`;
    if (kind === 'ink' || kind === 'polyline' || kind === 'polygon') {
      let d = `M${P(v[0], v[1])}`;
      if (v.length === 2) d += `L${P(v[0] + 0.01, v[1])}`;
      for (let i = 2; i + 1 < v.length; i += 2) d += `L${P(v[i], v[i + 1])}`;
      return { d: kind === 'polygon' ? `${d}Z` : d, closed: kind === 'polygon' };
    }
    const [x0, y0, x1, y1] = v;
    if (kind === 'rect') {
      return { d: `M${P(x0, y0)}L${P(x1, y0)}L${P(x1, y1)}L${P(x0, y1)}Z`, closed: true };
    }
    if (kind === 'ellipse') {
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      const rx = Math.abs(x1 - x0) / 2;
      const ry = Math.abs(y1 - y0) / 2;
      return { d: `M${P(cx - rx, cy)}A${rx} ${ry} 0 1 0 ${P(cx + rx, cy)}A${rx} ${ry} 0 1 0 ${P(cx - rx, cy)}Z`, closed: true };
    }
    if (kind === 'arrow') {
      const [h0, h1] = arrowHead(x0, y0, x1, y1, headSize(w));
      return { d: `M${P(x0, y0)}L${P(x1, y1)}M${P(h0[0], h0[1])}L${P(x1, y1)}L${P(h1[0], h1[1])}`, closed: false };
    }
    return { d: `M${P(x0, y0)}L${P(x1, y1)}`, closed: false };
  };

  const strokes: ReactNode[] = [];
  const marks: ReactNode[] = [];
  const frames: ReactNode[] = [];
  const pickable = tool === 'select';

  /** One drawn shape plus, in select mode, a wider invisible twin that is easy to hit. */
  const pushShape = (a: Annot, key: string, d: string, closed: boolean, stroke: number, faded = false) => {
    const sel = a.id === selected;
    const op = (a.opacity ?? 1) * (faded ? 0.25 : 1);
    strokes.push(
      <path
        key={key}
        d={d}
        className={`ann-shape${sel ? ' sel' : ''}`}
        stroke={a.color}
        strokeWidth={stroke}
        fill={closed && a.fill ? a.fill : 'none'}
        opacity={op < 1 ? op : undefined}
        strokeLinecap="round"
        strokeLinejoin="round"
      />,
    );
    if (pickable) {
      strokes.push(
        <path
          key={`${key}:hit`}
          d={d}
          className={`ann-hit${closed && a.fill ? ' solid' : ''}${isMovable(a) ? ' movable' : ''}`}
          data-annot={a.id}
          strokeWidth={Math.max(10, stroke + 6)}
          onPointerDown={grab(a)}
        />,
      );
    }
  };

  const frameStyle = (box: number[], rot = 0): CSSProperties => {
    const f = frameOf(box, rot);
    const [cx, cy] = toView(...fromFrame(f, f.tw / 2, f.th / 2));
    const delta = (((viewRot - rot) % 360) + 360) % 360;
    const w = f.tw * scale;
    const h = f.th * scale;
    return { left: cx - w / 2, top: cy - h / 2, width: w, height: h, transform: delta ? `rotate(${delta}deg)` : undefined };
  };

  const renderText = (a: Annot, isEditing: boolean) => {
    const { lines, size, lh } = textLines(a);
    const sel = a.id === selected && !isEditing;
    const style: CSSProperties = {
      ...frameStyle(a.box!, a.rot),
      color: a.color,
      background: a.fill ?? undefined,
      boxShadow: a.width > 0 ? `inset 0 0 0 ${a.width * scale}px ${a.color}` : undefined,
      opacity: a.opacity !== undefined && a.opacity < 1 ? a.opacity : undefined,
      fontFamily: `'${FONT_FAMILY}', sans-serif`,
      fontSize: size * scale,
      lineHeight: `${lh * scale}px`,
      padding: PAD * scale,
    };
    frames.push(
      <div
        key={a.id}
        className={`ann-frame ann-text${sel ? ' is-sel' : ''}${isEditing ? ' is-editing' : ''}${pickable || tool === 'text' || tool === 'callout' ? ' live' : ''}`}
        data-annot={a.id}
        style={style}
        onPointerDown={grab(a)}
        onDoubleClick={editOnDouble(a)}
      >
        {isEditing ? (
          <TextEditor a={a} scale={scale} />
        ) : (
          lines.map((l, i) => (
            <div key={i} className="ann-line" style={{ height: lh * scale }}>
              {l || '​'}
            </div>
          ))
        )}
      </div>,
    );
  };

  const renderNote = (a: Annot, isEditing: boolean) => {
    const style = frameStyle(a.box!, a.rot);
    const sel = a.id === selected;
    frames.push(
      <div
        key={a.id}
        className={`ann-frame ann-note${sel ? ' is-sel' : ''}${pickable || tool === 'note' ? ' live' : ''}`}
        data-annot={a.id}
        title={a.text || 'Note'}
        style={{ ...style, opacity: a.opacity !== undefined && a.opacity < 1 ? a.opacity : undefined }}
        onPointerDown={grab(a)}
        onDoubleClick={editOnDouble(a)}
      >
        <svg viewBox="0 0 20 20" width="100%" height="100%" aria-hidden>
          <g transform="matrix(1 0 0 -1 0 20)">
            <path d={NOTE_ICON.bubble} fill={a.color} stroke="#1a1c1c" strokeWidth={0.9} strokeLinejoin="round" />
            <path d={NOTE_ICON.lines} stroke="#1a1c1c" strokeWidth={1.1} strokeLinecap="round" fill="none" />
          </g>
        </svg>
      </div>,
    );
    if (isEditing) {
      const [x0, y0, x1] = bounds(viewPts(a.box!));
      // open to the right of the icon, or to its left near the page's right edge
      const right = x1 + 8 + POPUP_W < unit.width * scale + 120;
      frames.push(<NotePopup key={`${a.id}:pop`} a={a} left={right ? x1 + 8 : x0 - 8 - POPUP_W} top={y0} />);
    }
  };

  const renderStamp = (a: Annot) => {
    const sel = a.id === selected;
    frames.push(
      <div
        key={a.id}
        className={`ann-frame ann-stamp${sel ? ' is-sel' : ''}${pickable ? ' live' : ''}`}
        data-annot={a.id}
        title={a.label}
        style={{ ...frameStyle(a.box!, a.rot), opacity: a.opacity !== undefined && a.opacity < 1 ? a.opacity : undefined }}
        onPointerDown={grab(a)}
      >
        {a.image ? <img src={imageUrl(a.image)} alt="" draggable={false} /> : a.art ? <ArtView art={a.art} /> : null}
      </div>,
    );
  };

  const ed = editing && editing.annot.pageKey === page.key ? editing : null;
  const list = ed?.isNew ? [...mine, ed.annot] : mine;

  for (const raw of list) {
    let a = raw;
    if (gesture?.id === a.id) a = preview(gesture);
    if (ed?.annot.id === a.id) a = ed.annot;
    const isEditing = ed?.annot.id === a.id;
    if (a.kind === 'highlight') {
      a.quads?.forEach((q, i) => {
        const b = quadBox(q);
        marks.push(
          <i
            key={`${a.id}:${i}`}
            className={a.id === selected ? 'sel' : undefined}
            data-annot={a.id}
            style={{
              left: b.left,
              top: b.top,
              width: b.right - b.left,
              height: b.bottom - b.top,
              background: a.color,
              opacity: a.opacity !== undefined && a.opacity < 1 ? a.opacity : undefined,
            }}
            onPointerDown={grab(a)}
          />,
        );
      });
    } else if (a.kind === 'underline' || a.kind === 'strike') {
      a.quads?.forEach((q, i) => {
        const v = viewPts(q);
        const f = LINE_AT[a.kind as 'underline' | 'strike'];
        const h = Math.hypot(v[6] - v[0], v[7] - v[1]);
        const l = [v[0] + (v[6] - v[0]) * f, v[1] + (v[7] - v[1]) * f, v[2] + (v[4] - v[2]) * f, v[3] + (v[5] - v[3]) * f];
        pushShape(a, `${a.id}:${i}`, shapePath('line', l, 1).d, false, Math.max(1, h * 0.06));
      });
    } else if (a.kind === 'ink') {
      a.paths?.forEach((p, i) =>
        pushShape(a, `${a.id}:${i}`, shapePath('ink', viewPts(p), 0).d, false, a.width * scale, !!erased?.has(`${a.id}:${i}`)),
      );
    } else if (a.kind === 'cloud' && a.pts) {
      const { start, segs } = cloudPath(a.pts, a.width);
      const P = (x: number, y: number) => toView(x, y).map((v) => v.toFixed(2)).join(' ');
      const d = `M${P(start[0], start[1])}${segs.map((s) => `C${P(s[0], s[1])} ${P(s[2], s[3])} ${P(s[4], s[5])}`).join('')}Z`;
      pushShape(a, a.id, d, true, a.width * scale);
    } else if (a.kind === 'text') {
      if (a.box) renderText(a, isEditing);
    } else if (a.kind === 'callout') {
      if (a.box && a.pts) {
        const tip = a.pts;
        const joint = calloutJoint(a.box, tip);
        const lw = Math.max(0.75, a.width);
        const [h0, h1] = arrowHead(joint[0], joint[1], tip[0], tip[1], headSize(lw));
        const P = (x: number, y: number) => toView(x, y).map((v) => v.toFixed(2)).join(' ');
        const d = `M${P(joint[0], joint[1])}L${P(tip[0], tip[1])}M${P(h0[0], h0[1])}L${P(tip[0], tip[1])}L${P(h1[0], h1[1])}`;
        pushShape(a, `${a.id}:leader`, d, false, lw * scale);
        renderText(a, isEditing);
      }
    } else if (a.kind === 'note') {
      if (a.box) renderNote(a, isEditing);
    } else if (a.kind === 'stamp') {
      if (a.box) renderStamp(a);
    } else if (a.pts) {
      const { d, closed } = shapePath(a.kind, viewPts(a.pts), a.width * scale);
      pushShape(a, a.id, d, closed, a.width * scale);
    }
  }

  // selection: a dashed box around things without handles, handles on the rest
  let selection: ReactNode = null;
  const selShown = selAnnot && (gesture?.id === selAnnot.id ? preview(gesture) : selAnnot);
  if (selShown && pickable && !(ed && ed.annot.id === selShown.id)) {
    const hs = handlesOf(selShown);
    const showBox = selShown.kind === 'ink' || selShown.kind === 'polygon' || selShown.kind === 'polyline';
    const [x0, y0, x1, y1] = bounds(viewPts(pointsOf(selShown)));
    const c = [(x0 + x1) / 2, (y0 + y1) / 2];
    selection = (
      <>
        {showBox && (
          <div className="ann-selbox" data-annot-sel style={{ left: x0 - 4, top: y0 - 4, width: x1 - x0 + 8, height: y1 - y0 + 8 }} />
        )}
        {hs.map((h) => {
          const [hx, hy] = toView(h.x, h.y);
          let cursor = 'crosshair';
          if (h.key.startsWith('c') || h.key.startsWith('k')) cursor = (hx - c[0]) * (hy - c[1]) > 0 ? 'nwse-resize' : 'nesw-resize';
          else if (h.key === 'e' || h.key === 'w') cursor = (((viewRot - (selShown.rot ?? 0)) % 180) + 180) % 180 ? 'ns-resize' : 'ew-resize';
          else if (h.key === 'tip') cursor = 'move';
          return (
            <div
              key={h.key}
              className="ann-handle"
              data-annot-sel
              style={{ left: hx, top: hy, cursor }}
              onPointerDown={grabHandle(selShown, h.key)}
            />
          );
        })}
      </>
    );
  }

  const st = isDrawing(tool) || isClicked(tool) ? styled(tool as AnnotKind) : null;
  const draftNode = (() => {
    if (!draft || !st) return null;
    const w = st.width * scale;
    let pts = draft.pts;
    if (isClicked(draft.kind) && hover) pts = [...pts, ...hover];
    const kind = draft.kind === 'polygon' && pts.length < 6 ? 'polyline' : draft.kind;
    let d: string;
    let closed = false;
    if (kind === 'cloud') {
      const [x0, y0, x1, y1] = pts;
      const k = scale;
      const { start, segs } = cloudPath([x0 / k, y0 / k, x1 / k, y1 / k], st.width);
      const P = (x: number, y: number) => `${(x * k).toFixed(2)} ${(y * k).toFixed(2)}`;
      d = `M${P(start[0], start[1])}${segs.map((s) => `C${P(s[0], s[1])} ${P(s[2], s[3])} ${P(s[4], s[5])}`).join('')}Z`;
      closed = true;
    } else {
      ({ d, closed } = shapePath(kind, pts, w));
    }
    return (
      <path
        d={d}
        stroke={st.color}
        strokeWidth={w}
        fill={closed && st.fill ? st.fill : 'none'}
        opacity={st.opacity !== undefined && st.opacity < 1 ? st.opacity : undefined}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="ann-shape"
      />
    );
  })();

  // what waits to be placed follows the cursor; while dragging, it fills the dragged box
  let ghostNode: ReactNode = null;
  if (placingNow && (ghost || draft?.kind === 'stamp')) {
    const p = placingNow;
    let w: number;
    let h: number;
    let left: number;
    let top: number;
    const ratio = p.size[0] / p.size[1];
    const d = draft?.kind === 'stamp' ? draft.pts : null;
    if (d && !p.mark && isSizingDrag(d)) {
      w = Math.max(Math.abs(d[2] - d[0]), Math.abs(d[3] - d[1]) * ratio);
      h = w / ratio;
      left = d[2] >= d[0] ? d[0] : d[0] - w;
      top = d[3] >= d[1] ? d[1] : d[1] - h;
    } else {
      const at = ghost ?? [d![0], d![1]];
      const k = p.mark ? (11 * scale) / p.size[1] : scale;
      w = p.size[0] * k;
      h = p.size[1] * k;
      left = at[0] - (p.mark === 'date' ? PAD * scale : w / 2);
      top = at[1] - h / 2;
    }
    ghostNode = (
      <div
        className={`ann-ghost${p.mark === 'date' ? ' is-date' : ''}`}
        style={{ left, top, width: p.mark === 'date' ? undefined : w, height: h, fontSize: 11 * scale, fontFamily: `'${FONT_FAMILY}', sans-serif` }}
        aria-hidden
      >
        {p.mark === 'date' ? todayText() : p.image ? <img src={imageUrl(p.image)} alt="" draggable={false} /> : p.art ? <ArtView art={p.art} /> : null}
      </div>
    );
  }

  const gestureHandlers = { onPointerMove: onGestureMove, onPointerUp: onGestureUp, onPointerCancel: () => setGesture(null) };

  return (
    <>
      <div className={`marks${pickable ? ' ann-pick' : ''}`} {...gestureHandlers}>
        {marks}
      </div>
      <svg
        ref={svg}
        className={`annots${drawing ? ` drawing tool-${tool}` : ''}`}
        onPointerDown={onDown}
        onPointerMove={(e) => {
          onMove(e);
          onGestureMove(e);
        }}
        onPointerUp={() => {
          onUp();
          onGestureUp();
        }}
        onPointerLeave={() => {
          if (hover) setHover(null);
          if (ghost) setGhost(null);
        }}
        onPointerCancel={() => {
          setDraft(null);
          setErased(null);
          setGesture(null);
        }}
      >
        {strokes}
        {draftNode}
        {draft && isClicked(draft.kind) &&
          draft.pts.length >= 2 &&
          Array.from({ length: draft.pts.length / 2 }, (_, i) => (
            <circle key={i} className="ann-vertex" cx={draft.pts[i * 2]} cy={draft.pts[i * 2 + 1]} r={3} />
          ))}
      </svg>
      <div className="ann-html" {...gestureHandlers}>
        {frames}
        {selection}
        {ghostNode}
      </div>
    </>
  );
}

/** The text field laid exactly over a text box or callout while its text is typed. */
function TextEditor({ a, scale }: { a: Annot; scale: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const size = a.size ?? 12;
  return (
    <textarea
      ref={ref}
      className="ann-editor"
      aria-label={a.kind === 'callout' ? 'Callout text' : 'Text box text'}
      value={a.text ?? ''}
      wrap={a.wrap ? 'soft' : 'off'}
      spellCheck={false}
      style={{
        whiteSpace: a.wrap ? 'pre-wrap' : 'pre',
        padding: PAD * scale,
        // a little room on the right so the caret never scrolls the text
        width: a.wrap ? '100%' : `calc(100% + ${size * scale}px)`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => patchEditing({ text: e.target.value })}
      onBlur={() => commitEditing()}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          commitEditing();
        }
      }}
    />
  );
}

/** The small card where a sticky note's comment is typed. */
const POPUP_W = 232;

function NotePopup({ a, left, top }: { a: Annot; left: number; top: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <div className="ann-popup" style={{ left, top }} onPointerDown={(e) => e.stopPropagation()}>
      <div className="ann-popup-head">
        <span className="ann-popup-dot" style={{ background: a.color }} aria-hidden />
        Note
      </div>
      <textarea
        ref={ref}
        className="input ann-popup-text"
        aria-label="Note text"
        placeholder="Type your comment"
        rows={5}
        value={a.text ?? ''}
        onChange={(e) => patchEditing({ text: e.target.value })}
        onBlur={() => commitEditing()}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
            e.preventDefault();
            commitEditing();
          }
        }}
      />
      <div className="ann-popup-hint">Esc or a click outside closes the note</div>
    </div>
  );
}
