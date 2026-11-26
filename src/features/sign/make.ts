// Turning a drawn, typed or photographed signature into a transparent PNG.
import { canvasBlob, type Picture } from '../stamps/picture';

export interface Pt {
  x: number;
  y: number;
  /** milliseconds */
  t: number;
}

export type Stroke = Pt[];

/** Base pen width in pad pixels. */
export const PEN = 2.4;

/**
 * Draws strokes as a smooth pen: curves through the midpoints of the samples, a
 * little thinner where the pen moved fast. `k` scales pad pixels to canvas pixels.
 */
export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Stroke[], color: string, k: number, ox = 0, oy = 0) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const X = (p: Pt) => (p.x - ox) * k;
  const Y = (p: Pt) => (p.y - oy) * k;
  for (const s of strokes) {
    if (!s.length) continue;
    if (s.length === 1) {
      ctx.beginPath();
      ctx.arc(X(s[0]), Y(s[0]), (PEN * 0.6 * k) / 1, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    // width per sample from the speed, smoothed
    const widths: number[] = [PEN];
    for (let i = 1; i < s.length; i++) {
      const d = Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y);
      const v = d / Math.max(1, s[i].t - s[i - 1].t);
      const w = Math.min(PEN * 1.3, Math.max(PEN * 0.55, PEN * 1.3 - v * PEN * 0.45));
      widths.push(widths[i - 1] * 0.65 + w * 0.35);
    }
    let from = { x: X(s[0]), y: Y(s[0]) };
    for (let i = 1; i < s.length; i++) {
      const last = i === s.length - 1;
      const to = last ? { x: X(s[i]), y: Y(s[i]) } : { x: (X(s[i]) + X(s[i + 1])) / 2, y: (Y(s[i]) + Y(s[i + 1])) / 2 };
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      if (last) ctx.lineTo(to.x, to.y);
      else ctx.quadraticCurveTo(X(s[i]), Y(s[i]), to.x, to.y);
      ctx.lineWidth = widths[i] * k;
      ctx.stroke();
      from = to;
    }
  }
}

/** Crops a canvas to its non-transparent pixels (plus a margin) and encodes it as PNG. */
async function trimmed(canvas: HTMLCanvasElement, margin: number): Promise<Picture | null> {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const { width: w, height: h } = canvas;
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 10) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - margin);
  y0 = Math.max(0, y0 - margin);
  x1 = Math.min(w - 1, x1 + margin);
  y1 = Math.min(h - 1, y1 + margin);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(canvas, -x0, -y0);
  return { image: { bytes: await canvasBlob(out, 'image/png'), type: 'png' }, width: out.width, height: out.height };
}

/** A drawn signature at four times the pad's resolution. */
export async function strokesPicture(strokes: Stroke[], color: string): Promise<Picture | null> {
  const pts = strokes.flat();
  if (!pts.length) return null;
  const k = 4;
  const pad = PEN * 2;
  const x0 = Math.min(...pts.map((p) => p.x)) - pad;
  const y0 = Math.min(...pts.map((p) => p.y)) - pad;
  const x1 = Math.max(...pts.map((p) => p.x)) + pad;
  const y1 = Math.max(...pts.map((p) => p.y)) + pad;
  const c = document.createElement('canvas');
  c.width = Math.ceil((x1 - x0) * k);
  c.height = Math.ceil((y1 - y0) * k);
  drawStrokes(c.getContext('2d')!, strokes, color, k, x0, y0);
  return trimmed(c, 4);
}

/** Handwriting-style fonts that come with Windows and macOS, best first. */
const SCRIPT_FONTS = ['Segoe Script', 'Ink Free', 'Lucida Handwriting', 'Segoe Print', 'Brush Script MT', 'Freestyle Script', 'Snell Roundhand', 'Bradley Hand', 'Noteworthy'];

/** The handwriting fonts installed here (at most four), plus the system's generic one when there are few. */
export function scriptFonts(): { family: string; label: string }[] {
  const ctx = document.createElement('canvas').getContext('2d')!;
  const sample = 'Handwriting gjqy 0123';
  const widthIn = (font: string) => {
    ctx.font = font;
    return ctx.measureText(sample).width;
  };
  const mono = widthIn('40px monospace');
  const serif = widthIn('40px serif');
  const found = SCRIPT_FONTS.filter((f) => widthIn(`40px "${f}", monospace`) !== mono || widthIn(`40px "${f}", serif`) !== serif)
    .slice(0, 4)
    .map((f) => ({ family: `"${f}"`, label: f }));
  if (found.length < 2) found.push({ family: 'cursive', label: 'Handwriting' });
  return found;
}

/** A typed name drawn in a handwriting font. */
export async function typedPicture(text: string, family: string, color: string): Promise<Picture | null> {
  const t = text.trim();
  if (!t) return null;
  const size = 120;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  ctx.font = `${size}px ${family}, cursive`;
  const w = Math.ceil(ctx.measureText(t).width + size);
  c.width = Math.min(4000, w);
  c.height = Math.ceil(size * 1.9);
  ctx.font = `${size}px ${family}, cursive`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(t, size / 2, size * 1.25);
  return trimmed(c, 6);
}

/**
 * A photo or scan of a signature with its paper made transparent. `level` (0..1)
 * is how light a pixel must be to count as paper; the ink keeps its colour and
 * the edge between them fades.
 */
export async function scanPicture(source: ImageBitmap, level: number): Promise<Picture | null> {
  const k = Math.min(1, 1600 / Math.max(source.width, source.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(source.width * k));
  c.height = Math.max(1, Math.round(source.height * k));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, c.width, c.height);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const hi = Math.min(1, level + 0.07) * 255;
  const lo = Math.max(0, level - 0.07) * 255;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const a = lum >= hi ? 0 : lum <= lo ? 1 : (hi - lum) / (hi - lo);
    d[i + 3] = Math.round(d[i + 3] * a);
  }
  ctx.putImageData(img, 0, 0);
  return trimmed(c, 4);
}

/** Placed size in points: signatures about 5 cm wide, initials about 2 cm, never too tall. */
export function signatureSize(p: { width: number; height: number }, kind: 'signature' | 'initials'): [number, number] {
  const ratio = p.width / p.height;
  const [w, maxH] = kind === 'signature' ? [150, 56] : [60, 40];
  const h = Math.min(maxH, w / ratio);
  return [h * ratio, h];
}
