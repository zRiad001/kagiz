import { useEffect, useRef, useState } from 'react';
import { useStore } from '../app';
import { pointer, useLoupe } from './store';
import './zoom-tools.css';

export { useLoupe };

const SIZE = 220;
const MAG = 2.5;

/** The magnifier: copies the page picture under the pointer, enlarged, into a round lens. */
export function Loupe() {
  const held = useLoupe((s) => s.held);
  const sticky = useLoupe((s) => s.sticky);
  const hasDoc = useStore((s) => s.pages.length > 0);
  const lens = useRef<HTMLCanvasElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const on = (held || sticky) && hasDoc;

  // The M key and the last pointer position live in ./store (always loaded); the lens
  // follows the pointer only while it is shown.
  useEffect(() => {
    if (!on) return;
    setAt(pointer.at);
    const move = (e: PointerEvent) => setAt({ x: e.clientX, y: e.clientY });
    window.addEventListener('pointermove', move, { passive: true });
    return () => window.removeEventListener('pointermove', move);
  }, [on]);

  // draw what is under the pointer
  useEffect(() => {
    const c = lens.current;
    if (!on || !at || !c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(SIZE * dpr);
    c.height = Math.round(SIZE * dpr);
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    const page = document.elementsFromPoint(at.x, at.y).find((el) => el.classList.contains('page'));
    const src = page?.querySelector<HTMLCanvasElement>('.page-paper canvas');
    if (!src) return;
    const r = src.getBoundingClientRect();
    const kx = src.width / r.width;
    const ky = src.height / r.height;
    // source rectangle (canvas pixels) that the lens shows
    const sw = (SIZE / MAG) * kx;
    const sh = (SIZE / MAG) * ky;
    const sx = (at.x - r.left) * kx - sw / 2;
    const sy = (at.y - r.top) * ky - sh / 2;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  }, [on, at]);

  if (!on || !at) return null;
  return (
    <div className="loupe" style={{ left: at.x - SIZE / 2, top: at.y - SIZE / 2, width: SIZE, height: SIZE }} aria-hidden>
      <canvas ref={lens} />
    </div>
  );
}
