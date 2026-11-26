import { getSource, onSourceDropped, type PageRef } from '../doc';

export interface Hit {
  pageKey: string;
  /** each quad is 4 points in PDF coordinates: [x0,y0,...,x3,y3] */
  quads: number[][];
  /** distance from the top of the page (points), used only for scrolling */
  y: number;
}

interface Run {
  start: number;
  len: number;
  /** the text as drawn (same length as its folded form) */
  s: string;
  /** generic font family of the run, as pdf.js reports it */
  fam: string;
  t: number[];
  w: number;
  h: number;
}

interface PageText {
  text: string;
  runs: Run[];
  toView: (x: number, y: number) => number[];
}

// Length-preserving case folding. Dotted and dotless i (İ / I / ı) all fold to "i"
// so Turkic-language text does not break search.
const SPECIAL: Record<string, string> = { İ: 'i', I: 'i', ı: 'i' };
export function fold(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const m = SPECIAL[c];
    if (m) {
      out += m;
      continue;
    }
    const l = c.toLowerCase();
    out += l.length === 1 ? l : c;
  }
  return out;
}

let ruler: CanvasRenderingContext2D | null = null;

/**
 * Where the character at `offset` starts inside a run of text, as a fraction (0..1)
 * of the run's drawn width. Measured with a font of the same family, because letters
 * are not equally wide: counting characters puts a mid-line match visibly off.
 */
export function measureFraction(text: string, offset: number, family = 'sans-serif'): number {
  if (offset <= 0) return 0;
  if (offset >= text.length) return 1;
  ruler ??= document.createElement('canvas').getContext('2d');
  if (!ruler) return offset / text.length;
  ruler.font = `100px ${family}`;
  const whole = ruler.measureText(text).width;
  return whole > 0 ? ruler.measureText(text.slice(0, offset)).width / whole : offset / text.length;
}

const cache = new Map<string, Promise<PageText>>();
// the text of a file that was unloaded is not needed any more
onSourceDropped((id) => {
  for (const key of cache.keys()) if (key.startsWith(`${id}:`)) cache.delete(key);
});

function pageText(p: PageRef): Promise<PageText> {
  const id = `${p.srcId}:${p.index}`;
  let hit = cache.get(id);
  if (!hit) {
    hit = (async () => {
      const page = await getSource(p.srcId).pdf.getPage(p.index + 1);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      let text = '';
      const runs: Run[] = [];
      for (const it of tc.items) {
        if (!('str' in it)) continue;
        if (it.str) {
          runs.push({
            start: text.length,
            len: it.str.length,
            s: it.str,
            fam: (tc.styles as Record<string, { fontFamily?: string }>)[it.fontName]?.fontFamily || 'sans-serif',
            t: it.transform as number[],
            w: it.width,
            h: it.height,
          });
          text += fold(it.str);
        }
        if (it.hasEOL && text && !/[\s-]$/.test(text)) text += ' ';
      }
      return { text, runs, toView: (x: number, y: number) => vp.convertToViewportPoint(x, y) as number[] };
    })();
    cache.set(id, hit);
  }
  return hit;
}

function quad(r: Run, f0: number, f1: number): number[] {
  const [a, b, c, d, e, f] = r.t;
  const ul = Math.hypot(a, b) || 1;
  const vl = Math.hypot(c, d) || 1;
  const ux = a / ul;
  const uy = b / ul;
  const vx = c / vl;
  const vy = d / vl;
  const h = r.h || vl;
  const x0 = e + ux * r.w * f0 - vx * h * 0.25;
  const y0 = f + uy * r.w * f0 - vy * h * 0.25;
  const dx = ux * r.w * (f1 - f0);
  const dy = uy * r.w * (f1 - f0);
  const hx = vx * h * 1.15;
  const hy = vy * h * 1.15;
  return [x0, y0, x0 + dx, y0 + dy, x0 + dx + hx, y0 + dy + hy, x0 + hx, y0 + hy];
}

export async function findHits(pages: PageRef[], query: string, cancelled: () => boolean): Promise<Hit[]> {
  const q = fold(query.trim());
  const hits: Hit[] = [];
  if (!q) return hits;
  for (const p of pages) {
    if (cancelled()) return hits;
    const pt = await pageText(p);
    let from = 0;
    for (;;) {
      const at = pt.text.indexOf(q, from);
      if (at < 0) break;
      const end = at + q.length;
      const quads: number[][] = [];
      for (const r of pt.runs) {
        if (r.start + r.len <= at) continue;
        if (r.start >= end) break;
        const a = Math.max(at, r.start) - r.start;
        const b = Math.min(end, r.start + r.len) - r.start;
        quads.push(quad(r, measureFraction(r.s, a, r.fam), measureFraction(r.s, b, r.fam)));
      }
      if (quads.length) {
        const q0 = quads[0];
        let y = Infinity;
        for (let i = 0; i < 8; i += 2) y = Math.min(y, pt.toView(q0[i], q0[i + 1])[1]);
        hits.push({ pageKey: p.key, quads, y });
      }
      from = end;
    }
  }
  return hits;
}
