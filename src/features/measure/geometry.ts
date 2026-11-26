// Measuring maths. Every point is in PDF user space (points, 1/72 inch), so results
// do not depend on zoom or page rotation.

export type Unit = 'mm' | 'cm' | 'in' | 'pt';
export type Kind = 'distance' | 'perimeter' | 'area';

export const UNITS: Unit[] = ['mm', 'cm', 'in', 'pt'];
export const PT_PER: Record<Unit, number> = { mm: 72 / 25.4, cm: 72 / 2.54, in: 72, pt: 1 };
const DECIMALS: Record<Unit, number> = { mm: 1, cm: 2, in: 2, pt: 1 };
export const KIND_LABEL: Record<Kind, string> = { distance: 'Distance', perimeter: 'Perimeter', area: 'Area' };

export function pathLength(pts: number[], closed: boolean): number {
  let len = 0;
  const n = pts.length / 2;
  for (let i = 1; i < n; i++) len += Math.hypot(pts[2 * i] - pts[2 * i - 2], pts[2 * i + 1] - pts[2 * i - 1]);
  if (closed && n > 2) len += Math.hypot(pts[0] - pts[2 * n - 2], pts[1] - pts[2 * n - 1]);
  return len;
}

/** Area of a simple polygon (shoelace formula), in square points. */
export function polygonArea(pts: number[]): number {
  const n = pts.length / 2;
  let a = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += pts[2 * i] * pts[2 * j + 1] - pts[2 * j] * pts[2 * i + 1];
  }
  return Math.abs(a) / 2;
}

/** Centre of gravity of a polygon; falls back to the average of its corners. */
export function centroid(pts: number[]): [number, number] {
  const n = pts.length / 2;
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const f = pts[2 * i] * pts[2 * j + 1] - pts[2 * j] * pts[2 * i + 1];
    a += f;
    cx += (pts[2 * i] + pts[2 * j]) * f;
    cy += (pts[2 * i + 1] + pts[2 * j + 1]) * f;
  }
  if (Math.abs(a) < 1e-6) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      sx += pts[2 * i];
      sy += pts[2 * i + 1];
    }
    return [sx / n, sy / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

/** Real length in the chosen unit. `ratio` = real millimetres per millimetre on the page. */
export const toUnit = (pt: number, unit: Unit, ratio: number) => (pt * ratio) / PT_PER[unit];

export function fmtLength(pt: number, unit: Unit, ratio: number): string {
  return `${toUnit(pt, unit, ratio).toFixed(DECIMALS[unit])} ${unit}`;
}

export function fmtArea(pt2: number, unit: Unit, ratio: number): string {
  const v = (pt2 * ratio * ratio) / (PT_PER[unit] * PT_PER[unit]);
  return `${v.toFixed(DECIMALS[unit])} ${unit}²`;
}

/** The value shown for a measurement: main line plus, for areas, the perimeter. */
export function valueOf(kind: Kind, pts: number[], unit: Unit, ratio: number): { main: string; sub?: string } {
  if (kind === 'area') {
    return { main: fmtArea(polygonArea(pts), unit, ratio), sub: fmtLength(pathLength(pts, true), unit, ratio) };
  }
  return { main: fmtLength(pathLength(pts, false), unit, ratio) };
}

/** One line of text for the list and the clipboard. */
export function valueLine(kind: Kind, pts: number[], unit: Unit, ratio: number): string {
  const v = valueOf(kind, pts, unit, ratio);
  return v.sub ? `${v.main} (perimeter ${v.sub})` : v.main;
}

/** Snaps the point (vx, vy) to 0, 45 or 90 degrees around (ax, ay), keeping its distance. View space. */
export function snap45(ax: number, ay: number, vx: number, vy: number): [number, number] {
  const len = Math.hypot(vx - ax, vy - ay);
  const step = Math.PI / 4;
  const ang = Math.round(Math.atan2(vy - ay, vx - ax) / step) * step;
  return [ax + len * Math.cos(ang), ay + len * Math.sin(ang)];
}
