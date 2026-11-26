import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { PageLayerProps } from '../api';
import { useStore } from '../app';
import { AREA, isRedactTool, rectOf, TEXT, useRedact, type Mark } from './store';
import './redact.css';

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

interface Drag {
  kind: 'create' | 'move' | 'resize';
  id?: string;
  handle?: Handle;
  x0: number;
  y0: number;
  orig: Box;
  moved: boolean;
}

/** Joins the per-glyph boxes of a selection into one box per text line. */
function mergeLines(rects: (Box & { text: string })[]) {
  const sorted = [...rects].sort((a, b) => a.t - b.t || a.l - b.l);
  const lines: (Box & { text: string })[] = [];
  for (const r of sorted) {
    const line = lines.find((ln) => {
      const overlap = Math.min(ln.b, r.b) - Math.max(ln.t, r.t);
      return overlap > 0.5 * Math.min(ln.b - ln.t, r.b - r.t);
    });
    if (line) {
      line.l = Math.min(line.l, r.l);
      line.r = Math.max(line.r, r.r);
      line.t = Math.min(line.t, r.t);
      line.b = Math.max(line.b, r.b);
      line.text += r.text;
    } else {
      lines.push({ ...r });
    }
  }
  return lines;
}

const clip = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > 48 ? `${t.slice(0, 47)}…` : t || 'Text';
};

export function RedactLayer({ page, unit, scale }: PageLayerProps) {
  const tool = useStore((s) => s.tool);
  const all = useRedact((s) => s.marks);
  const sel = useRedact((s) => s.sel);
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [live, setLive] = useState<{ id: string | null; box: Box } | null>(null);

  const active = isRedactTool(tool);
  const mine = all.filter((m) => m.pageKey === page.key);

  const toView = (x: number, y: number) => {
    const [vx, vy] = unit.convertToViewportPoint(x, y);
    return [vx * scale, vy * scale];
  };
  const toPdf = (px: number, py: number) => unit.convertToPdfPoint(px / scale, py / scale) as number[];
  const boxOf = (r: Mark['rect']): Box => {
    const a = toView(r[0], r[1]);
    const b = toView(r[2], r[3]);
    return { l: Math.min(a[0], b[0]), t: Math.min(a[1], b[1]), r: Math.max(a[0], b[0]), b: Math.max(a[1], b[1]) };
  };
  const rectFromBox = (b: Box): Mark['rect'] => {
    const p = toPdf(b.l, b.t);
    const q = toPdf(b.r, b.b);
    return rectOf(p[0], p[1], q[0], q[1]);
  };

  // Mark text: with the text tool on, the part of a finished selection that lies on
  // this page becomes one mark per line.
  useEffect(() => {
    if (tool !== TEXT) return;
    const apply = () => {
      const s = window.getSelection();
      const host = root.current;
      const layer = host?.parentElement?.querySelector('.textLayer');
      if (!s || s.isCollapsed || !s.rangeCount || !host || !layer) return;
      const range = s.getRangeAt(0);
      if (!range.intersectsNode(layer)) return;
      const box = host.getBoundingClientRect();
      const rects: (Box & { text: string })[] = [];
      const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!range.intersectsNode(node)) continue;
        const part = document.createRange();
        part.selectNodeContents(node);
        if (node === range.startContainer) part.setStart(node, range.startOffset);
        if (node === range.endContainer) part.setEnd(node, range.endOffset);
        let text = part.toString();
        for (const cr of part.getClientRects()) {
          if (cr.width > 0.5 && cr.height > 0.5) {
            rects.push({ l: cr.left - box.left, t: cr.top - box.top, r: cr.right - box.left, b: cr.bottom - box.top, text });
            text = '';
          }
        }
      }
      if (!rects.length) return;
      // A little air around the glyphs so anti-aliased edges are covered too.
      const pad = Math.max(0.6, 0.6 * scale);
      const added = useRedact.getState().add(
        mergeLines(rects)
          .filter((r) => r.text.trim())
          .map((r) => ({
            pageKey: page.key,
            rect: rectFromBox({ l: r.l - pad, t: r.t - pad, r: r.r + pad, b: r.b + pad }),
            label: clip(r.text),
          })),
      );
      if (added) setTimeout(() => window.getSelection()?.removeAllRanges(), 0);
    };
    apply();
    const onUp = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.('.mat')) setTimeout(apply, 0);
    };
    document.addEventListener('pointerup', onUp);
    return () => document.removeEventListener('pointerup', onUp);
    // rectFromBox depends only on unit and scale
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, page.key, unit, scale]);

  if (!active && !mine.length) return null;

  const local = (e: ReactPointerEvent) => {
    const b = root.current!.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };
  const capture = (e: ReactPointerEvent) => {
    try {
      root.current?.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer may already be gone */
    }
  };

  const start = (e: ReactPointerEvent, d: Omit<Drag, 'x0' | 'y0' | 'moved'>) => {
    e.preventDefault();
    e.stopPropagation();
    const [x, y] = local(e);
    drag.current = { ...d, x0: x, y0: y, moved: false };
    capture(e);
  };

  const onRootDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (tool !== AREA || e.button !== 0 || e.target !== e.currentTarget) return;
    const [x, y] = local(e);
    useRedact.getState().select(null);
    start(e, { kind: 'create', orig: { l: x, t: y, r: x, b: y } });
    setLive({ id: null, box: { l: x, t: y, r: x, b: y } });
  };

  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const [x, y] = local(e);
    const dx = x - d.x0;
    const dy = y - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < 2) return;
    d.moved = true;
    const o = d.orig;
    let b: Box;
    if (d.kind === 'create') {
      b = { l: Math.min(o.l, x), t: Math.min(o.t, y), r: Math.max(o.l, x), b: Math.max(o.t, y) };
    } else if (d.kind === 'move') {
      b = { l: o.l + dx, t: o.t + dy, r: o.r + dx, b: o.b + dy };
    } else {
      const h = d.handle!;
      b = { ...o };
      if (h.includes('w')) b.l = o.l + dx;
      if (h.includes('e')) b.r = o.r + dx;
      if (h.includes('n')) b.t = o.t + dy;
      if (h.includes('s')) b.b = o.b + dy;
      b = { l: Math.min(b.l, b.r), r: Math.max(b.l, b.r), t: Math.min(b.t, b.b), b: Math.max(b.t, b.b) };
    }
    setLive({ id: d.id ?? null, box: b });
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    const l = live;
    setLive(null);
    if (!d || !d.moved || !l) return;
    const b = l.box;
    const st = useRedact.getState();
    if (d.kind === 'create') {
      if (b.r - b.l >= 3 && b.b - b.t >= 3) st.add([{ pageKey: page.key, rect: rectFromBox(b), label: 'Area' }]);
    } else if (d.id && b.r - b.l >= 2 && b.b - b.t >= 2) {
      st.update(d.id, rectFromBox(b));
    }
  };

  return (
    <div
      ref={root}
      className={`page-layer rd-layer${tool === AREA ? ' is-drawing' : ''}`}
      onPointerDown={onRootDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => {
        drag.current = null;
        setLive(null);
      }}
    >
      {mine.map((m) => {
        const b = live && live.id === m.id ? live.box : boxOf(m.rect);
        const isSel = active && sel === m.id;
        return (
          <div
            key={m.id}
            className={`rd-mark${isSel ? ' is-sel' : ''}${active ? ' is-live' : ''}`}
            style={{ left: b.l, top: b.t, width: b.r - b.l, height: b.b - b.t }}
            title={m.label === 'Area' ? 'Marked area' : `Marked: ${m.label}`}
            onPointerDown={
              active
                ? (e) => {
                    if (e.button !== 0) return;
                    useRedact.getState().select(m.id);
                    start(e, { kind: 'move', id: m.id, orig: boxOf(m.rect) });
                  }
                : undefined
            }
          >
            {isSel &&
              HANDLES.map((h) => (
                <span
                  key={h}
                  className={`rd-handle h-${h}`}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    start(e, { kind: 'resize', id: m.id, handle: h, orig: boxOf(m.rect) });
                  }}
                />
              ))}
          </div>
        );
      })}
      {live && live.id === null && (
        <div
          className="rd-mark is-draft"
          style={{ left: live.box.l, top: live.box.t, width: live.box.r - live.box.l, height: live.box.b - live.box.t }}
        />
      )}
    </div>
  );
}
