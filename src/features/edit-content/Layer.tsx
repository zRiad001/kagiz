import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as RPE } from 'react';
import type { PageLayerProps } from '../api';
import { useStore } from '../app';
import { analyse, type Analysis, type BlockInfo } from './analysis';
import { commitDraft, layers, moveBlock, changeImage, placeImage, placeLink, sampleColors, blockOf } from './actions';
import type { Pt } from './blocks';
import { inv, mul, type M } from './content';
import { EDIT_FAMILY, faceMetrics, faceOf, measureFace, useFaces } from './faces';
import { openLinkDialog } from './LinkDialog';
import { EDIT, IMAGE, isEcTool, LINK, TEXT, useEc, type Draft } from './store';
import '../redact/modebar.css';
import './edit-content.css';

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

interface Drag {
  kind: 'block' | 'image' | 'resize' | 'place' | 'link';
  id?: string;
  handle?: Handle;
  x0: number;
  y0: number;
  orig: Box;
  moved: boolean;
}

interface Live {
  kind: Drag['kind'];
  id?: string;
  box: Box;
  /** picture of the thing being dragged, cut from the page */
  snap?: string;
  /** what was under it, painted over the old place while dragging */
  bg?: string;
  from?: Box;
}

const rgbCss = (c: number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;

/** Focuses the open text box (after a formatting button took the focus). */
export function focusDraft() {
  setTimeout(() => document.querySelector<HTMLTextAreaElement>('.ec-draft')?.focus(), 0);
}

export function EcLayer({ page, index, proxy, unit, scale }: PageLayerProps) {
  const tool = useStore((s) => s.tool);
  const busy = useStore((s) => !!s.busy);
  const active = isEcTool(tool);
  const draft = useEc((s) => s.draft);
  const sel = useEc((s) => s.sel);
  const pending = useEc((s) => s.pending);
  const reselect = useEc((s) => s.reselect);
  useFaces((s) => s.ready);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [hover, setHover] = useState<[number, number] | null>(null);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    analyse(page, proxy)
      .then((a) => alive && setAnalysis(a))
      .catch((e) => console.error('edit mode could not read the page', e));
    return () => {
      alive = false;
    };
  }, [active, page, proxy]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!active || !el) return;
    layers.set(page.key, { el, unit, scale, page, analysis });
    return () => {
      if (layers.get(page.key)?.el === el) layers.delete(page.key);
    };
  }, [active, page, unit, scale, analysis]);

  // after a change, select the same thing again on the re-read page
  useEffect(() => {
    if (!analysis || !reselect || reselect.pageIndex !== index) return;
    const [x, y] = reselect.at;
    if (reselect.kind === 'image') {
      const hit = analysis.images.find((im) => {
        const xs = im.corners.map((c) => c[0]);
        const ys = im.corners.map((c) => c[1]);
        return x >= Math.min(...xs) - 1 && x <= Math.max(...xs) + 1 && y >= Math.min(...ys) - 1 && y <= Math.max(...ys) + 1;
      });
      useEc.getState().set({ reselect: null, sel: hit ? { kind: 'image', pageKey: page.key, id: hit.id } : null });
    } else {
      const hit = analysis.blocks.find((b) => Math.hypot(b.block.quad[3][0] - x, b.block.quad[3][1] - y) < Math.max(3, b.block.size));
      useEc.getState().set({ reselect: null, sel: hit ? { kind: 'block', pageKey: page.key, id: hit.block.id } : null });
    }
  }, [analysis, reselect, index, page.key]);

  if (!active) return null;

  const V = (p: Pt): Pt => {
    const [x, y] = unit.convertToViewportPoint(p[0], p[1]);
    return [x * scale, y * scale];
  };
  const P = (x: number, y: number): Pt => unit.convertToPdfPoint(x / scale, y / scale) as Pt;
  /** page-space unit vector of a screen direction */
  const dirOf = (x: number, y: number, dx: number, dy: number): Pt => {
    const a = P(x, y);
    const b = P(x + dx * scale, y + dy * scale);
    return [b[0] - a[0], b[1] - a[1]];
  };
  const boxOf = (pts: Pt[]): Box => {
    const v = pts.map(V);
    return {
      l: Math.min(...v.map((p) => p[0])),
      t: Math.min(...v.map((p) => p[1])),
      r: Math.max(...v.map((p) => p[0])),
      b: Math.max(...v.map((p) => p[1])),
    };
  };
  const frame = (quad: Pt[]): CSSProperties => {
    const tl = V(quad[3]);
    const tr = V(quad[2]);
    const bl = V(quad[0]);
    return {
      left: tl[0],
      top: tl[1],
      width: Math.hypot(tr[0] - tl[0], tr[1] - tl[1]),
      height: Math.hypot(bl[0] - tl[0], bl[1] - tl[1]),
      transform: `rotate(${Math.atan2(tr[1] - tl[1], tr[0] - tl[0])}rad)`,
    };
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const b = root.current!.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top] as const;
  };
  const capture = (e: RPE) => {
    try {
      root.current?.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer may already be gone */
    }
  };

  /** Cuts the area `b` (CSS px) out of the rendered page as an image. */
  const snapshot = (b: Box): string | undefined => {
    const canvas = root.current?.parentElement?.querySelector('.page-paper canvas') as HTMLCanvasElement | null;
    if (!canvas || !root.current) return undefined;
    const k = canvas.width / root.current.clientWidth;
    const w = Math.max(1, Math.round((b.r - b.l) * k));
    const h = Math.max(1, Math.round((b.b - b.t) * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(canvas, b.l * k, b.t * k, w, h, 0, 0, w, h);
    return c.toDataURL();
  };

  const start = (e: RPE, d: Omit<Drag, 'x0' | 'y0' | 'moved'>) => {
    e.preventDefault();
    e.stopPropagation();
    const [x, y] = local(e);
    drag.current = { ...d, x0: x, y0: y, moved: false };
    capture(e);
  };

  const openBlock = (info: BlockInfo) => {
    const b = info.block;
    const ink = info.verdict.ops.length ? info.color : sampleColors(page.key, b.quad).ink;
    const style = { size: Math.round(b.size * 10) / 10, color: ink, bold: info.bold, italic: info.italic, align: b.align };
    useEc.getState().set({
      sel: null,
      draft: {
        kind: 'block',
        pageKey: page.key,
        blockId: b.id,
        info,
        bg: sampleColors(page.key, b.quad).bg,
        text: b.text,
        original: b.text,
        style,
        originalStyle: style,
        colorTouched: false,
      },
    });
  };

  const onRootDown = (e: RPE<HTMLDivElement>) => {
    if (e.button !== 0 || busy) return;
    const [x, y] = local(e);
    const st = useEc.getState();
    if (tool === TEXT) {
      e.preventDefault();
      st.set({
        sel: null,
        draft: {
          kind: 'new',
          pageKey: page.key,
          at: P(x, y),
          u: dirOf(x, y, 1, 0),
          v: dirOf(x, y, 0, 1),
          text: '',
          original: '',
          style: { ...st.style },
          originalStyle: { ...st.style },
          colorTouched: true,
        },
      });
      return;
    }
    if (tool === IMAGE && st.pending) {
      start(e, { kind: 'place', orig: { l: x, t: y, r: x, b: y } });
      return;
    }
    if (tool === LINK) {
      start(e, { kind: 'link', orig: { l: x, t: y, r: x, b: y } });
      setLive({ kind: 'link', box: { l: x, t: y, r: x, b: y } });
      return;
    }
    if (tool === EDIT) st.set({ sel: null });
  };

  const placeBox = (x: number, y: number, d?: Drag): Box => {
    const p = useEc.getState().pending!;
    const ratio = p.w / p.h;
    if (!d || !d.moved) {
      // natural size (1 px = 0.75 pt), at most 60% of the page
      const [pw, ph] = [root.current!.clientWidth, root.current!.clientHeight];
      let w = p.w * 0.75 * scale;
      let h = p.h * 0.75 * scale;
      const k = Math.min(1, (0.6 * pw) / w, (0.6 * ph) / h);
      w *= k;
      h *= k;
      return { l: x, t: y, r: x + w, b: y + h };
    }
    let w = Math.abs(x - d.x0);
    let h = Math.abs(y - d.y0);
    if (w / h > ratio) h = w / ratio;
    else w = h * ratio;
    const l = x < d.x0 ? d.x0 - w : d.x0;
    const t = y < d.y0 ? d.y0 - h : d.y0;
    return { l, t, r: l + w, b: t + h };
  };

  const onMove = (e: RPE) => {
    const [x, y] = local(e);
    const d = drag.current;
    if (!d) {
      if (tool === IMAGE && pending) setHover([x, y]);
      return;
    }
    const dx = x - d.x0;
    const dy = y - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    if (!d.moved) {
      d.moved = true;
      if (d.kind === 'block' || d.kind === 'image' || d.kind === 'resize') {
        const info = d.kind === 'block' ? blockOf(page.key, d.id) : null;
        const quad = info ? info.block.quad : analysis?.images.find((i) => i.id === d.id)?.corners;
        const bg = quad ? rgbCss(sampleColors(page.key, quad).bg) : '#fff';
        setLive({ kind: d.kind, id: d.id, box: d.orig, from: d.orig, snap: snapshot(d.orig), bg });
      }
    }
    const o = d.orig;
    if (d.kind === 'block' || d.kind === 'image') {
      setLive((lv) => lv && { ...lv, box: { l: o.l + dx, t: o.t + dy, r: o.r + dx, b: o.b + dy } });
    } else if (d.kind === 'resize') {
      const h = d.handle!;
      const b = { ...o };
      if (h.includes('w')) b.l = o.l + dx;
      if (h.includes('e')) b.r = o.r + dx;
      if (h.includes('n')) b.t = o.t + dy;
      if (h.includes('s')) b.b = o.b + dy;
      if (h.length === 2) {
        // corners keep the picture's proportions
        const ratio = (o.r - o.l) / (o.b - o.t);
        const w = Math.abs(b.r - b.l);
        const hh = Math.abs(b.b - b.t);
        if (w / hh > ratio) {
          const nh = w / ratio;
          if (h.includes('n')) b.t = b.b - nh;
          else b.b = b.t + nh;
        } else {
          const nw = hh * ratio;
          if (h.includes('w')) b.l = b.r - nw;
          else b.r = b.l + nw;
        }
      }
      const nb = { l: Math.min(b.l, b.r), r: Math.max(b.l, b.r), t: Math.min(b.t, b.b), b: Math.max(b.t, b.b) };
      setLive((lv) => lv && { ...lv, box: nb });
    } else if (d.kind === 'place') {
      setHover(null);
      setLive({ kind: 'place', box: placeBox(x, y, d) });
    } else if (d.kind === 'link') {
      setLive({ kind: 'link', box: { l: Math.min(d.x0, x), t: Math.min(d.y0, y), r: Math.max(d.x0, x), b: Math.max(d.y0, y) } });
    }
  };

  const onUp = (e: RPE) => {
    const d = drag.current;
    drag.current = null;
    const lv = live;
    setLive(null);
    if (!d) return;
    const [x, y] = local(e);
    if (d.kind === 'block') {
      const info = blockOf(page.key, d.id);
      if (!info) return;
      if (!d.moved) {
        openBlock(info);
        return;
      }
      const a = P(d.x0, d.y0);
      const b = P(x, y);
      void moveBlock(page.key, info.block.id, [b[0] - a[0], b[1] - a[1]]);
      return;
    }
    if ((d.kind === 'image' || d.kind === 'resize') && d.moved && lv) {
      const o = d.orig;
      const n = lv.box;
      const sx = (n.r - n.l) / (o.r - o.l);
      const sy = (n.b - n.t) / (o.b - o.t);
      if (!(sx > 0.01 && sy > 0.01)) return;
      const tv: M = [sx, 0, 0, sy, (n.l - o.l * sx) / scale, (n.t - o.t * sy) / scale];
      const A = unit.transform as unknown as M;
      const tp = mul(mul(A, tv), inv(A));
      void changeImage(page.key, d.id!, { kind: 'transform', tp });
      return;
    }
    if (d.kind === 'place') {
      const p = useEc.getState().pending;
      if (!p) return;
      const b = placeBox(x, y, d);
      const tl = P(b.l, b.t);
      const tr = P(b.r, b.t);
      const bl = P(b.l, b.b);
      const matrix: M = [tr[0] - tl[0], tr[1] - tl[1], tl[0] - bl[0], tl[1] - bl[1], bl[0], bl[1]];
      setHover(null);
      void placeImage(page.key, p.bytes, p.png, matrix).then((ok) => {
        if (!ok) return;
        URL.revokeObjectURL(p.url);
        useEc.getState().set({ pending: null, last: EDIT });
        useStore.getState().setTool(EDIT);
      });
      return;
    }
    if (d.kind === 'link' && lv) {
      const b = lv.box;
      if (b.r - b.l < 4 || b.b - b.t < 4) return;
      const p = P(b.l, b.t);
      const q = P(b.r, b.b);
      const rect: [number, number, number, number] = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
      // keep the area visible while the user types where it should lead
      setLive(lv);
      void openLinkDialog().then(async (target) => {
        if (target) await placeLink(page.key, rect, target);
        setLive(null);
      });
    }
  };

  const blocks = tool === EDIT && analysis ? analysis.blocks : [];
  const images = tool === EDIT && analysis ? analysis.images : [];
  const editingId = draft?.kind === 'block' && draft.pageKey === page.key ? draft.blockId : undefined;
  const editing = editingId ? draft?.info : undefined;

  return (
    <div
      ref={root}
      className={`page-layer ec-layer tool-${tool.split('.')[1]}${busy ? ' is-busy' : ''}`}
      onPointerDown={onRootDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerLeave={() => setHover(null)}
      onPointerCancel={() => {
        drag.current = null;
        setLive(null);
      }}
    >
      {images.map((im) => {
        const b = boxOf(im.corners);
        if (b.r - b.l < 3 || b.b - b.t < 3) return null;
        const isSel = sel?.kind === 'image' && sel.pageKey === page.key && sel.id === im.id;
        const moving = live && live.id === im.id;
        return (
          <div
            key={im.id}
            className={`ec-image${isSel ? ' is-sel' : ''}${im.removable ? '' : ' is-locked'}${moving ? ' is-hidden' : ''}`}
            style={{ left: b.l, top: b.t, width: b.r - b.l, height: b.b - b.t }}
            title={im.removable ? 'Picture: drag to move, drag a corner to resize' : `This picture cannot be changed here: ${im.why}`}
            onPointerDown={(e) => {
              if (e.button !== 0 || busy) return;
              useEc.getState().set({ sel: { kind: 'image', pageKey: page.key, id: im.id } });
              if (im.removable) start(e, { kind: 'image', id: im.id, orig: b });
              else e.stopPropagation();
            }}
          >
            {isSel &&
              im.removable &&
              HANDLES.map((h) => (
                <span
                  key={h}
                  className={`ec-handle h-${h}`}
                  onPointerDown={(e) => {
                    if (e.button !== 0 || busy) return;
                    start(e, { kind: 'resize', id: im.id, handle: h, orig: b });
                  }}
                />
              ))}
          </div>
        );
      })}
      {blocks.map((info) => {
        if (info.block.id === editingId) return null;
        const isSel = sel?.kind === 'block' && sel.pageKey === page.key && sel.id === info.block.id;
        const moving = live && live.id === info.block.id;
        return (
          <div
            key={info.block.id}
            className={`ec-block${info.verdict.exact ? '' : ' is-cover'}${isSel ? ' is-sel' : ''}${moving ? ' is-hidden' : ''}`}
            style={frame(info.block.quad)}
            title={info.verdict.exact ? 'Click to edit, drag to move' : `Click to edit. This text cannot be removed exactly (${info.verdict.why}); it would be covered instead.`}
            onPointerDown={(e) => {
              if (e.button !== 0 || busy) return;
              start(e, { kind: 'block', id: info.block.id, orig: boxOf(info.block.quad) });
            }}
          />
        );
      })}
      {live?.from && live.bg && <div className="ec-ghost-bg" style={{ left: live.from.l, top: live.from.t, width: live.from.r - live.from.l, height: live.from.b - live.from.t, background: live.bg }} />}
      {live && live.kind !== 'link' && live.kind !== 'place' && (
        <div className="ec-ghost" style={{ left: live.box.l, top: live.box.t, width: live.box.r - live.box.l, height: live.box.b - live.box.t }}>
          {live.snap && <img src={live.snap} alt="" draggable={false} />}
        </div>
      )}
      {live?.kind === 'link' && <div className="ec-rect" style={{ left: live.box.l, top: live.box.t, width: live.box.r - live.box.l, height: live.box.b - live.box.t }} />}
      {tool === IMAGE && pending && (live?.kind === 'place' || hover) && (() => {
        const b = live?.kind === 'place' ? live.box : placeBox(hover![0], hover![1]);
        return (
          <div className="ec-place" style={{ left: b.l, top: b.t, width: b.r - b.l, height: b.b - b.t }}>
            <img src={pending.url} alt="" draggable={false} />
          </div>
        );
      })()}
      {draft && draft.pageKey === page.key && (
        <DraftBox draft={draft} editing={editing} V={V} scale={scale} />
      )}
    </div>
  );
}

function DraftBox({ draft, editing, V, scale }: { draft: Draft; editing?: BlockInfo; V: (p: Pt) => Pt; scale: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const bgRef = useRef<string | null>(null);
  const s = draft.style;
  const face = faceOf(s.bold, s.italic);
  const m = faceMetrics();
  const fontPx = s.size * scale;
  const lines = draft.text.split('\n');
  const widest = Math.max(0, ...lines.map((l) => measureFace(face, l, s.size))) * scale;
  const slack = Math.max(8, fontPx);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  let left: number;
  let top: number;
  let angle = 0;
  let lh: number;
  let offset: number;
  let minWidth = 0;
  let cover: CSSProperties | null = null;
  if (draft.kind === 'new' || !editing) {
    const tl = V(draft.at ?? [0, 0]);
    left = tl[0];
    top = tl[1];
    lh = m.lh * fontPx;
    offset = 0;
  } else {
    const b = editing.block;
    const u = b.dir;
    const n: Pt = [-u[1], u[0]];
    const a0 = Math.min(...b.lines.map((l) => l.a0));
    const b0 = b.lines[0].b;
    const o = V([u[0] * a0 + n[0] * b0, u[1] * a0 + n[1] * b0]);
    const ox = V([u[0] * (a0 + 1) + n[0] * b0, u[1] * (a0 + 1) + n[1] * b0]);
    angle = Math.atan2(ox[1] - o[1], ox[0] - o[0]);
    left = o[0];
    top = o[1];
    const k = s.size / b.size;
    lh = (b.gap || 1.2 * b.size) * k * scale;
    offset = -((lh - m.lh * fontPx) / 2 + m.asc * fontPx);
    const a1 = Math.max(...b.lines.map((l) => l.a1));
    minWidth = (a1 - a0) * scale;
    if (bgRef.current === null) bgRef.current = rgbCss(draft.bg ?? sampleColors(draft.pageKey, b.quad).bg);
    const tl = V(b.quad[3]);
    const tr = V(b.quad[2]);
    const bl = V(b.quad[0]);
    const pad = 2;
    cover = {
      left: tl[0],
      top: tl[1],
      width: Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) + pad,
      height: Math.hypot(bl[0] - tl[0], bl[1] - tl[1]) + pad,
      transform: `rotate(${angle}rad) translate(-${pad / 2}px, -${pad / 2}px)`,
      background: bgRef.current,
    };
  }
  const width = Math.max(minWidth, widest);

  return (
    <>
      {cover && <div className="ec-cover" style={cover} />}
      <textarea
        ref={ref}
        className="ec-draft"
        aria-label={draft.kind === 'new' ? 'New text' : 'Edit text'}
        spellCheck={false}
        wrap="off"
        value={draft.text}
        style={{
          left,
          top,
          width,
          height: Math.max(1, lines.length) * lh + 2,
          paddingRight: slack,
          transform: `rotate(${angle}rad) translateY(${offset}px)`,
          font: `${s.italic ? 'italic ' : ''}${s.bold ? 700 : 400} ${fontPx}px/${lh}px "${EDIT_FAMILY}"`,
          color: s.color,
          textAlign: s.align,
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onChange={(e) => {
          const d = useEc.getState().draft;
          if (d) useEc.getState().set({ draft: { ...d, text: e.target.value } });
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void commitDraft();
          }
        }}
      />
    </>
  );
}
