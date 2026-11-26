// Snapshot (loaded when the tool is first switched on): drag a rectangle on a page; that area is drawn at twice the screen
// resolution and copied to the clipboard as a picture.
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { PageLayerProps } from '../api';
import { Button, notify, state, useStore } from '../app';
import { ViewPill } from '../hand-tool/ViewPill';
import './snapshot.css';

import { SNAP } from './tool';
/** largest side of the copied picture, in pixels */
const MAX_SIDE = 6000;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

async function copyArea({ proxy, unit, scale }: PageLayerProps, box: Box) {
  // twice the on-screen sharpness, never a monster bitmap
  let k = 2 * scale;
  const side = Math.max(box.w, box.h) * (k / scale);
  if (side > MAX_SIDE) k *= MAX_SIDE / side;
  const rotation = unit.rotation;
  const vp = proxy.getViewport({ scale: k, rotation });
  const f = k / scale;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(box.w * f));
  canvas.height = Math.max(1, Math.round(box.h * f));
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await proxy.render({ canvas, canvasContext: ctx, viewport: vp, transform: [1, 0, 0, 1, -box.x * f, -box.y * f] }).promise;
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error('could not encode the picture');
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

export function SnapLayer(props: PageLayerProps) {
  const on = useStore((s) => s.tool === SNAP);
  const host = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  if (!on) return null;

  const at = (e: ReactPointerEvent) => {
    const r = host.current!.getBoundingClientRect();
    return [Math.max(0, Math.min(r.width, e.clientX - r.left)), Math.max(0, Math.min(r.height, e.clientY - r.top))];
  };
  const box = drag && {
    x: Math.min(drag.x0, drag.x1),
    y: Math.min(drag.y0, drag.y1),
    w: Math.abs(drag.x1 - drag.x0),
    h: Math.abs(drag.y1 - drag.y0),
  };

  return (
    <div
      ref={host}
      className="page-layer snap-layer"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* pointer already gone */
        }
        const [x, y] = at(e);
        setDrag({ x0: x, y0: y, x1: x, y1: y });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const [x, y] = at(e);
        setDrag({ ...drag, x1: x, y1: y });
      }}
      onPointerUp={() => {
        if (!box) return;
        setDrag(null);
        if (box.w < 4 || box.h < 4) return;
        copyArea(props, box)
          .then(() => {
            notify('Snapshot copied. Paste it anywhere with Ctrl+V');
            state().setTool('select');
          })
          .catch((err) => {
            console.error(err);
            notify('The snapshot could not be copied to the clipboard. Try again.', 'error');
          });
      }}
      onPointerCancel={() => setDrag(null)}
    >
      {box && <div className="snap-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
    </div>
  );
}

export function SnapPill() {
  const on = useStore((s) => s.tool === SNAP && s.mode === 'read' && s.pages.length > 0);
  if (!on) return null;
  return (
    <ViewPill>
      <span>
        <b>Snapshot</b> · drag over a page to copy that area as a picture
      </span>
      <Button onClick={() => state().setTool('select')} title="Cancel (Esc)">
        Cancel
      </Button>
    </ViewPill>
  );
}

