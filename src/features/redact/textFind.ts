// Finds text on pages and turns each match into rectangles in PDF user space.
// Positions come from pdf.js text content: each text run has a transform and a width;
// where a match starts inside a run is estimated by measuring the run's text with a
// font of the same family, then padded so the whole glyphs are covered.
import { getSource, type PageRef } from '../app';
import type { Mark } from './store';

interface Run {
  start: number;
  str: string;
  t: number[];
  w: number;
  h: number;
  family: string;
}

interface PageText {
  text: string;
  runs: Run[];
}

const cache = new Map<string, Promise<PageText>>();

function pageText(p: PageRef): Promise<PageText> {
  const id = `${p.srcId}:${p.index}`;
  let hit = cache.get(id);
  if (!hit) {
    hit = (async () => {
      const page = await getSource(p.srcId).pdf.getPage(p.index + 1);
      const tc = await page.getTextContent();
      let text = '';
      const runs: Run[] = [];
      for (const it of tc.items) {
        if (!('str' in it)) continue;
        if (it.str) {
          const family = tc.styles[it.fontName]?.fontFamily ?? 'sans-serif';
          runs.push({ start: text.length, str: it.str, t: it.transform as number[], w: it.width, h: it.height, family });
          text += it.str;
        }
        if (it.hasEOL && text && !text.endsWith('\n')) text += '\n';
      }
      return { text, runs };
    })();
    cache.set(id, hit);
    hit.catch(() => cache.delete(id));
  }
  return hit;
}

let measureCtx: CanvasRenderingContext2D | null = null;
/** Fraction of the run's width taken by its first `k` characters. */
function frac(r: Run, k: number): number {
  if (k <= 0) return 0;
  if (k >= r.str.length) return 1;
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return k / r.str.length;
  measureCtx.font = `100px ${r.family}`;
  const all = measureCtx.measureText(r.str).width;
  return all > 0 ? measureCtx.measureText(r.str.slice(0, k)).width / all : k / r.str.length;
}

/** Axis-aligned box (PDF user space) around characters [a, b) of a run. */
function runBox(r: Run, a: number, b: number): Mark['rect'] {
  const [ta, tb, tc, td, te, tf] = r.t;
  const ul = Math.hypot(ta, tb) || 1;
  const vl = Math.hypot(tc, td) || 1;
  const ux = ta / ul;
  const uy = tb / ul;
  const vx = tc / vl;
  const vy = td / vl;
  const h = r.h || vl;
  // Generous on purpose: a redaction box that is slightly too big is harmless,
  // one that leaves the edge of a glyph visible is not.
  const padX = h * 0.12;
  const f0 = r.w * frac(r, a) - (a > 0 ? padX : padX * 0.5);
  const f1 = r.w * frac(r, b) + (b < r.str.length ? padX : padX * 0.5);
  const lo = -0.28 * h;
  const hi = 1.0 * h;
  const pts = [
    [f0, lo],
    [f1, lo],
    [f1, hi],
    [f0, hi],
  ].map(([s, v]) => [te + ux * s + vx * v, tf + uy * s + vy * v]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Joins boxes of one match that sit on the same line. */
function joinLine(boxes: Mark['rect'][]): Mark['rect'][] {
  const out: Mark['rect'][] = [];
  for (const b of boxes) {
    const last = out[out.length - 1];
    if (last) {
      const overlap = Math.min(last[3], b[3]) - Math.max(last[1], b[1]);
      const hgt = Math.min(last[3] - last[1], b[3] - b[1]);
      const gap = Math.max(b[0] - last[2], last[0] - b[2]);
      if (overlap > 0.5 * hgt && gap < hgt) {
        out[out.length - 1] = [Math.min(last[0], b[0]), Math.min(last[1], b[1]), Math.max(last[2], b[2]), Math.max(last[3], b[3])];
        continue;
      }
    }
    out.push(b);
  }
  return out;
}

export interface Match {
  pageKey: string;
  pageIndex: number;
  text: string;
  rects: Mark['rect'][];
}

export const PATTERNS = {
  email: { label: 'E-mail addresses', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g },
  phone: {
    label: 'Phone numbers',
    re: /(?<![\w+])(?:\+|00)?\(?\d{1,4}\)?(?:[ .-]?\(?\d{2,4}\)?){2,5}(?![\w])/g,
    keep: (s: string) => {
      const n = s.replace(/\D/g, '').length;
      return n >= 7 && n <= 15;
    },
  },
  date: {
    label: 'Dates',
    re: /(?<!\w)(?:\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2})|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\.?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?,?\s+\d{4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})(?!\w)/gi,
  },
  digits: { label: 'Long numbers (card, account, ID)', re: /(?<![\d])\d(?:[ -]?\d){7,}(?![\d])/g },
} as const;

export type PatternId = keyof typeof PATTERNS;

/** Builds the expression for a search. Throws on an invalid regular expression. */
export function buildRegex(o: { pattern: PatternId | 'text'; term: string; regex: boolean; matchCase: boolean }): RegExp | null {
  if (o.pattern !== 'text') return new RegExp(PATTERNS[o.pattern].re.source, PATTERNS[o.pattern].re.flags);
  if (!o.term.trim()) return null;
  const src = o.regex ? o.term : o.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(src, `g${o.matchCase ? '' : 'i'}`);
}

export async function findMatches(
  pages: { page: PageRef; index: number }[],
  re: RegExp,
  keep: ((s: string) => boolean) | undefined,
  cancelled: () => boolean,
): Promise<Match[]> {
  const out: Match[] = [];
  for (const { page, index } of pages) {
    if (cancelled()) return out;
    const pt = await pageText(page);
    re.lastIndex = 0;
    for (let m = re.exec(pt.text); m; m = re.exec(pt.text)) {
      if (!m[0].length) {
        re.lastIndex++;
        continue;
      }
      const raw = m[0].replace(/\s+$/, '');
      if (!raw || (keep && !keep(raw))) continue;
      const at = m.index;
      const end = at + raw.length;
      const boxes: Mark['rect'][] = [];
      for (const r of pt.runs) {
        if (r.start + r.str.length <= at) continue;
        if (r.start >= end) break;
        const a = Math.max(at, r.start) - r.start;
        const b = Math.min(end, r.start + r.str.length) - r.start;
        if (r.str.slice(a, b).trim()) boxes.push(runBox(r, a, b));
      }
      if (boxes.length) out.push({ pageKey: page.key, pageIndex: index, text: raw, rects: joinLine(boxes) });
    }
  }
  return out;
}
