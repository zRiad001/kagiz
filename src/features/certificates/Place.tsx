// The short "drag a box" step of a visible certificate signature.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { FileSignature } from 'lucide-react';
import type { PageLayerProps } from '../api';
import { Button, useStore } from '../app';
import { PLACE_TOOL, useCerts } from './store';
import './certificates.css';

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** default box for a single click, in points */
const DEFAULT_W = 200;
const DEFAULT_H = 56;

export function PlaceLayer({ index, unit, scale }: PageLayerProps) {
  const tool = useStore((s) => s.tool);
  const placing = useCerts((s) => s.placing);
  const root = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  if (tool !== PLACE_TOOL || !placing) return null;

  const local = (e: ReactPointerEvent) => {
    const r = root.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(r.width, e.clientX - r.left)), y: Math.max(0, Math.min(r.height, e.clientY - r.top)) };
  };
  const finish = (b: Box) => {
    const p = unit.convertToPdfPoint(b.l / scale, b.t / scale) as number[];
    const q = unit.convertToPdfPoint(b.r / scale, b.b / scale) as number[];
    placing.resolve({ page: index, rect: [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])] });
  };

  return (
    <div
      ref={root}
      className="page-layer cs-place"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        try {
          root.current?.setPointerCapture(e.pointerId);
        } catch {
          /* pointer already gone */
        }
        const p = local(e);
        start.current = p;
        setBox({ l: p.x, t: p.y, r: p.x, b: p.y });
      }}
      onPointerMove={(e) => {
        const s = start.current;
        if (!s) return;
        const p = local(e);
        setBox({ l: Math.min(s.x, p.x), t: Math.min(s.y, p.y), r: Math.max(s.x, p.x), b: Math.max(s.y, p.y) });
      }}
      onPointerUp={(e) => {
        const s = start.current;
        start.current = null;
        if (!s || !box) return;
        const r = root.current!.getBoundingClientRect();
        let b = box;
        // a click (or a tiny drag) places a box of the usual size with its corner there
        if (b.r - b.l < 12 * scale || b.b - b.t < 8 * scale) {
          const w = Math.min(DEFAULT_W * scale, r.width);
          const h = Math.min(DEFAULT_H * scale, r.height);
          const p = local(e);
          const l = Math.min(Math.max(0, p.x - w / 2), r.width - w);
          const t = Math.min(Math.max(0, p.y - h / 2), r.height - h);
          b = { l, t, r: l + w, b: t + h };
        }
        setBox(null);
        finish(b);
      }}
      onPointerCancel={() => {
        start.current = null;
        setBox(null);
      }}
    >
      {box && (
        <div className="cs-draft" style={{ left: box.l, top: box.t, width: box.r - box.l, height: box.b - box.t }}>
          <span>Digitally signed by {placing.name}</span>
        </div>
      )}
    </div>
  );
}

export function PlaceBar() {
  const tool = useStore((s) => s.tool);
  const placing = useCerts((s) => s.placing);
  const mode = useStore((s) => s.mode);
  // leaving the tool (Esc, another tool, another mode) cancels the step
  useEffect(() => {
    if (placing && (tool !== PLACE_TOOL || mode !== 'read')) placing.resolve(null);
  }, [tool, mode, placing]);
  if (!placing || tool !== PLACE_TOOL) return null;
  return (
    <div className="cs-bar" role="toolbar" aria-label="Place certificate signature">
      <span className="cs-bar-title">
        <FileSignature size={17} aria-hidden />
        Place certificate signature
      </span>
      <span className="cs-bar-hint">Drag a box on the page where the signature should appear, or click for the usual size. Esc cancels.</span>
      <Button onClick={() => placing.resolve(null)}>Cancel</Button>
    </div>
  );
}
