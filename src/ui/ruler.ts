// Ruler: zero sits at the corner of the current page, units are millimetres.
// The tick step adapts to the zoom so labels never collide.

export interface RulerInput {
  horizontal: boolean;
  /** where the page starts, in the ruler's own coordinates (px) */
  origin: number;
  /** length of the page along this axis (px) */
  span: number;
  pxPerMm: number;
  /** pointer position (px) or null */
  cursor: number | null;
}

const MINOR = [1, 2, 5, 10, 20, 50, 100];
const LABEL = [10, 20, 50, 100, 200, 500, 1000];

export function drawRuler(canvas: HTMLCanvasElement, r: RulerInput) {
  const cssW = canvas.clientWidth;
  const cssH = canvas.clientHeight;
  if (!cssW || !cssH) return;
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
  }
  const cs = getComputedStyle(canvas);
  const tick = cs.getPropertyValue('--ruler-tick').trim() || '#7a8581';
  const sheet = cs.getPropertyValue('--ruler-sheet').trim() || '#fff';
  const mark = cs.getPropertyValue('--mark-deep').trim() || '#e9b800';

  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const len = r.horizontal ? cssW : cssH;
  const thick = r.horizontal ? cssH : cssW;
  // From here on always draw as "x along the length, y across the thickness".
  if (!r.horizontal) ctx.setTransform(0, dpr, dpr, 0, 0, 0);

  if (r.span > 0) {
    ctx.fillStyle = sheet;
    ctx.fillRect(r.origin, 0, r.span, thick);
  }

  if (r.pxPerMm > 0) {
    const minor = MINOR.find((m) => m * r.pxPerMm >= 4) ?? 100;
    const label = LABEL.find((m) => m * r.pxPerMm >= 46 && m % minor === 0) ?? 1000;
    const mid = minor * 5;
    const first = Math.floor(-r.origin / r.pxPerMm / minor) * minor;
    const last = Math.ceil((len - r.origin) / r.pxPerMm / minor) * minor;

    ctx.strokeStyle = tick;
    ctx.fillStyle = tick;
    ctx.lineWidth = 1;
    ctx.font = '500 9px "IBM Plex Sans", system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.beginPath();
    for (let mm = first; mm <= last; mm += minor) {
      const x = Math.round(r.origin + mm * r.pxPerMm) + 0.5;
      const isLabel = mm % label === 0;
      const size = isLabel ? thick : mm % mid === 0 ? 7 : 4;
      ctx.moveTo(x, thick);
      ctx.lineTo(x, thick - size);
      if (isLabel) {
        if (r.horizontal) {
          ctx.fillText(String(mm), x + 3, 2);
        } else {
          // on the vertical ruler the labels read bottom to top
          ctx.save();
          ctx.translate(x - 3, 2);
          ctx.scale(-1, 1);
          ctx.fillText(String(mm), 0, 0);
          ctx.restore();
        }
      }
    }
    ctx.stroke();
  }

  if (r.cursor !== null) {
    ctx.fillStyle = mark;
    ctx.fillRect(Math.round(r.cursor) - 1, 0, 2, thick);
  }
}
