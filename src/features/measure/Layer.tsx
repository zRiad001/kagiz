import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { PageLayerProps } from '../api';
import { useStore } from '../app';
import { finishDraft } from './tools';
import { centroid, fmtArea, fmtLength, pathLength, polygonArea, snap45, valueOf } from './geometry';
import { isMeasureTool, kindOfTool, useMeasure, type Draft, type Measurement } from './store';
import './measure.css';

const DOUBLE_MS = 450;

export function MeasureLayer({ page, unit: vp, scale }: PageLayerProps) {
  const tool = useStore((s) => s.tool);
  const items = useMeasure((s) => s.items);
  const sel = useMeasure((s) => s.sel);
  const draft = useMeasure((s) => s.draft);
  const unit = useMeasure((s) => s.unit);
  const ratio = useMeasure((s) => s.ratio);
  const root = useRef<HTMLDivElement>(null);
  const lastDown = useRef({ t: 0, x: 0, y: 0 });
  const [hover, setHover] = useState<number[] | null>(null);

  const active = isMeasureTool(tool);
  const mine = items.filter((m) => m.pageKey === page.key);
  const myDraft = draft && draft.pageKey === page.key ? draft : null;
  if (!active && !mine.length) return null;

  const toView = (x: number, y: number) => {
    const [vx, vy] = vp.convertToViewportPoint(x, y);
    return [vx * scale, vy * scale];
  };
  const toPdf = (px: number, py: number) => vp.convertToPdfPoint(px / scale, py / scale) as number[];
  const viewPts = (pts: number[]) => {
    const out: number[] = [];
    for (let i = 0; i < pts.length; i += 2) out.push(...toView(pts[i], pts[i + 1]));
    return out;
  };

  /** Pointer position on this page in PDF space; Shift snaps to 0/45/90 degrees from the last point. */
  const pointAt = (e: { clientX: number; clientY: number; shiftKey: boolean }, d: Draft | null) => {
    const b = root.current!.getBoundingClientRect();
    let x = e.clientX - b.left;
    let y = e.clientY - b.top;
    if (e.shiftKey && d && d.pts.length >= 2) {
      const [ax, ay] = toView(d.pts[d.pts.length - 2], d.pts[d.pts.length - 1]);
      [x, y] = snap45(ax, ay, x, y);
    }
    return { pdf: toPdf(x, y), view: [x, y] };
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!active || e.button !== 0) return;
    const st = useMeasure.getState();
    const target = e.target as Element;
    const hitId = target.closest?.('[data-mid]')?.getAttribute('data-mid');
    if (hitId && !st.draft) {
      e.preventDefault();
      st.select(hitId);
      return;
    }
    e.preventDefault();
    const d = st.draft && st.draft.pageKey === page.key ? st.draft : null;
    const { pdf, view } = pointAt(e, d);
    const now = performance.now();
    const prev = lastDown.current;
    const isDouble = now - prev.t < DOUBLE_MS && Math.hypot(view[0] - prev.x, view[1] - prev.y) < 6;
    lastDown.current = { t: isDouble ? 0 : now, x: view[0], y: view[1] };
    if (d && isDouble && (d.kind === 'perimeter' || d.kind === 'area')) {
      finishDraft();
      setHover(null);
      return;
    }
    st.select(null);
    if (!d) {
      st.setDraft({ pageKey: page.key, kind: kindOfTool(tool), pts: pdf });
      return;
    }
    const next = { ...d, pts: [...d.pts, ...pdf] };
    st.setDraft(next);
    if ((d.kind === 'distance' || d.kind === 'calibrate') && next.pts.length >= 4) {
      finishDraft();
      setHover(null);
    }
  };

  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!active) return;
    setHover(pointAt(e, myDraft).pdf);
  };

  // ---- drawing ----

  const label = (key: string, x: number, y: number, main: string, sub?: string, id?: string, live?: boolean) => (
    <div
      key={key}
      className={`ms-label${id && id === sel ? ' is-sel' : ''}${live ? ' is-live' : ''}`}
      style={{ left: x, top: y }}
      data-mid={id}
    >
      <span className="ms-label-main">{main}</span>
      {sub && <span className="ms-label-sub">perimeter {sub}</span>}
    </div>
  );

  const shapes: ReactNode[] = [];
  const labels: ReactNode[] = [];

  const draw = (m: Pick<Measurement, 'kind' | 'pts'>, key: string, id?: string, live?: boolean) => {
    const v = viewPts(m.pts);
    const pointsAttr = v.join(' ');
    const isSel = !!id && id === sel;
    const cls = `ms-shape${isSel ? ' is-sel' : ''}${live ? ' is-live' : ''}`;
    const closed = m.kind === 'area' && v.length >= 6;
    shapes.push(
      <g key={key} className={cls}>
        {closed ? <polygon className="ms-fill" points={pointsAttr} /> : null}
        {closed ? <polygon className="ms-halo" points={pointsAttr} /> : <polyline className="ms-halo" points={pointsAttr} />}
        {closed ? <polygon className="ms-line" points={pointsAttr} /> : <polyline className="ms-line" points={pointsAttr} />}
        {m.kind === 'distance' && v.length >= 4 && ticks(v)}
        {v.length >= 2 &&
          Array.from({ length: v.length / 2 }, (_, i) => <circle key={i} className="ms-dot" cx={v[2 * i]} cy={v[2 * i + 1]} r={2.2} />)}
        {id &&
          (closed ? (
            <polygon className="ms-hit" points={pointsAttr} data-mid={id} />
          ) : (
            <polyline className="ms-hit" points={pointsAttr} data-mid={id} />
          ))}
      </g>,
    );
    if (v.length < 4) return;
    if (m.kind === 'area') {
      if (v.length < 6) return;
      const [cx, cy] = centroid(m.pts);
      const [x, y] = toView(cx, cy);
      const val = valueOf('area', m.pts, unit, ratio);
      labels.push(label(key, x, y, val.main, val.sub, id, live));
    } else if (m.kind === 'distance') {
      labels.push(label(key, (v[0] + v[2]) / 2, (v[1] + v[3]) / 2, fmtLength(pathLength(m.pts, false), unit, ratio), undefined, id, live));
    } else {
      const n = v.length;
      labels.push(label(key, v[n - 2], v[n - 1] + 16, fmtLength(pathLength(m.pts, false), unit, ratio), undefined, id, live));
    }
  };

  for (const m of mine) draw(m, m.id, m.id);

  if (myDraft) {
    const pts = hover ? [...myDraft.pts, ...hover] : myDraft.pts;
    const kind = myDraft.kind === 'calibrate' ? 'distance' : myDraft.kind;
    draw({ kind, pts }, 'draft', undefined, true);
    // While drawing an area, also show the running area next to the pointer.
    if (myDraft.kind === 'area' && hover && pts.length >= 6) {
      const [x, y] = toView(hover[0], hover[1]);
      labels.pop();
      labels.push(label('draft-run', x + 14, y + 18, fmtArea(polygonArea(pts), unit, ratio), fmtLength(pathLength(pts, true), unit, ratio), undefined, true));
    }
  }

  return (
    <div
      ref={root}
      className={`page-layer ms-layer${active ? ' is-active' : ''}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerLeave={() => setHover(null)}
    >
      <svg className="ms-svg">{shapes}</svg>
      {labels}
    </div>
  );
}

/** Short end marks across both ends of a distance line, view space. */
function ticks(v: number[]) {
  const [x0, y0, x1, y1] = v;
  const len = Math.hypot(x1 - x0, y1 - y0) || 1;
  const nx = (-(y1 - y0) / len) * 5;
  const ny = ((x1 - x0) / len) * 5;
  const d = `M${x0 - nx} ${y0 - ny}L${x0 + nx} ${y0 + ny}M${x1 - nx} ${y1 - ny}L${x1 + nx} ${y1 + ny}`;
  return (
    <>
      <path className="ms-halo" d={d} />
      <path className="ms-line" d={d} />
    </>
  );
}
