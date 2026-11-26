import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { PageLayerProps } from '../api';
import { state, useStore } from '../app';
import { ZOOM_TOOL } from './store';
import './zoom-tools.css';

export { ZOOM_TOOL };

/** CSS pixels per point at zoom 1 (the viewer's own constant). */
const PT2PX = 96 / 72;

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/**
 * Zooms so that the point (`cx`, `cy`, in points of the page as shown) sits in the
 * middle of the window at zoom `z`.
 */
async function zoomTo(pageEl: HTMLElement, index: number, z: number, cx: number, cy: number) {
  const s = state();
  s.setZoom(z);
  // let the viewer lay the pages out at the new scale (and run its own scroll keeping)
  await nextFrame();
  await nextFrame();
  const mat = document.querySelector<HTMLElement>('.mat');
  if (!mat) return;
  const scale = state().zoom * PT2PX;
  let page = pageEl.isConnected ? pageEl : null;
  if (!page) {
    // the page left the rendered range: bring it back first
    state().goTo(index, cy);
    await nextFrame();
    await nextFrame();
    page = document.querySelectorAll<HTMLElement>('.page')[0] ?? null;
    if (!page) return;
  }
  const pr = page.getBoundingClientRect();
  const mr = mat.getBoundingClientRect();
  mat.scrollLeft += pr.left + cx * scale - (mr.left + mat.clientWidth / 2);
  mat.scrollTop += pr.top + cy * scale - (mr.top + mat.clientHeight / 2);
}

/** Drag a rectangle on a page: the view zooms so it fills the window. */
export function ZoomAreaLayer({ index, scale }: PageLayerProps) {
  const tool = useStore((s) => s.tool);
  const root = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const drag = useRef<Box | null>(null);
  const active = tool === ZOOM_TOOL;

  // Esc (or any other tool) drops a rectangle in progress
  useEffect(() => {
    if (!active) {
      drag.current = null;
      setBox(null);
    }
  }, [active]);

  if (!active) return null;

  const local = (e: ReactPointerEvent) => {
    const r = root.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  const finish = async (b: Box) => {
    const pageEl = root.current?.parentElement;
    if (!pageEl) return;
    const w = Math.abs(b.x1 - b.x0);
    const h = Math.abs(b.y1 - b.y0);
    const mat = document.querySelector<HTMLElement>('.mat');
    const viewW = (mat?.clientWidth ?? 800) - 24;
    const viewH = (mat?.clientHeight ?? 600) - 24;
    const cx = (b.x0 + b.x1) / 2 / scale;
    const cy = (b.y0 + b.y1) / 2 / scale;
    let z: number;
    if (w < 6 && h < 6) z = state().zoom * 1.6;
    else z = Math.min(viewW / ((w / scale) * PT2PX), viewH / ((h / scale) * PT2PX));
    state().setTool('select');
    await zoomTo(pageEl, index, z, cx, cy);
  };

  return (
    <div
      ref={root}
      className="page-layer zoom-area-layer"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        try {
          root.current?.setPointerCapture(e.pointerId);
        } catch {
          /* capture is a nicety */
        }
        const [x, y] = local(e);
        drag.current = { x0: x, y0: y, x1: x, y1: y };
        setBox(drag.current);
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const [x, y] = local(e);
        drag.current = { ...drag.current, x1: x, y1: y };
        setBox(drag.current);
      }}
      onPointerUp={() => {
        const b = drag.current;
        drag.current = null;
        setBox(null);
        if (b) void finish(b);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setBox(null);
      }}
    >
      {box && (
        <div
          className="zoom-area-box"
          style={{
            left: Math.min(box.x0, box.x1),
            top: Math.min(box.y0, box.y1),
            width: Math.abs(box.x1 - box.x0),
            height: Math.abs(box.y1 - box.y0),
          }}
        />
      )}
    </div>
  );
}
