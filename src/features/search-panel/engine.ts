// Document-wide text search for the Search panel. The text of each page comes from
// pdf.js, exactly like the quick find box (engine/search.ts), but this version also
// supports whole words and regular expressions and keeps the words around a match
// so the results can be listed with a snippet.
import { getSource, type PageRef } from '../app';
import { fold } from '../../engine/search';
import type { Hit } from '../../engine/search';

export type { Hit };

export interface Options {
  matchCase: boolean;
  wholeWords: boolean;
  regex: boolean;
}

interface Run {
  start: number;
  len: number;
  t: number[];
  w: number;
  h: number;
  /** the run's own text (same length as the part of `raw` it covers) */
  str: string;
  /** CSS font shorthand for measuring, or '' when it is not known */
  font: string;
}

interface PageText {
  /** the text as pdf.js reports it, runs joined, a space at line ends */
  raw: string;
  /** same length as `raw`, case-folded (İ, I and ı all become i) */
  folded: string;
  runs: Run[];
  toView: (x: number, y: number) => number[];
}

const cache = new Map<string, Promise<PageText>>();

export function clearTextCache() {
  cache.clear();
}

function pageText(p: PageRef): Promise<PageText> {
  const id = `${p.srcId}:${p.index}`;
  let hit = cache.get(id);
  if (!hit) {
    hit = (async () => {
      const page = await getSource(p.srcId).pdf.getPage(p.index + 1);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      let raw = '';
      const runs: Run[] = [];
      for (const it of tc.items) {
        if (!('str' in it)) continue;
        if (it.str) {
          const style = tc.styles[it.fontName];
          const size = Math.hypot(it.transform[2], it.transform[3]) || it.height;
          runs.push({
            start: raw.length,
            len: it.str.length,
            t: it.transform as number[],
            w: it.width,
            h: it.height,
            str: it.str,
            font: style?.fontFamily && size ? `${size}px ${style.fontFamily}` : '',
          });
          raw += it.str.replace(/[   ]/g, ' ');
        }
        if (it.hasEOL && raw && !/[\s-]$/.test(raw)) raw += ' ';
      }
      return { raw, folded: fold(raw), runs, toView: (x: number, y: number) => vp.convertToViewportPoint(x, y) as number[] };
    })();
    cache.set(id, hit);
    hit.catch(() => cache.delete(id));
  }
  return hit;
}

let ruler: CanvasRenderingContext2D | null | undefined;

/**
 * Where, as a fraction of the run's width, the character at `k` starts. Measured with
 * the run's own font, because letters are not equally wide; falls back to counting
 * characters when the font cannot be measured.
 */
function fraction(r: Run, k: number): number {
  if (k <= 0) return 0;
  if (k >= r.len) return 1;
  if (ruler === undefined) ruler = document.createElement('canvas').getContext('2d');
  if (ruler && r.font) {
    ruler.font = r.font;
    const total = ruler.measureText(r.str).width;
    if (total > 0) return Math.min(1, ruler.measureText(r.str.slice(0, k)).width / total);
  }
  return k / r.len;
}

/** The four corners of the part [f0, f1] (fractions of its width) of one text run, in PDF space. */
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

const WORD = /[\p{L}\p{N}_]/u;

function isWordEdge(text: string, at: number, end: number): boolean {
  const before = at > 0 ? text[at - 1] : '';
  const after = end < text.length ? text[end] : '';
  // surrogate pairs are rare enough in search terms; compare code units on the edges
  return !(before && WORD.test(before)) && !(after && WORD.test(after));
}

export type Matcher = { ok: true; find: (p: PageText) => [number, number][] } | { ok: false; error: string };

/** Builds the function that lists [start, end) of every match in one page. */
export function makeMatcher(query: string, o: Options): Matcher {
  if (o.regex) {
    let re: RegExp;
    try {
      re = new RegExp(query, o.matchCase ? 'g' : 'gi');
    } catch (e) {
      const msg = ((e as Error).message ?? 'invalid').replace(/^Invalid regular expression:\s*/i, '').replace(/^\/.*\/[a-z]*:\s*/i, '');
      return { ok: false, error: `This is not a valid regular expression: ${msg}` };
    }
    return {
      ok: true,
      find: (p) => {
        const out: [number, number][] = [];
        re.lastIndex = 0;
        for (let m = re.exec(p.raw); m; m = re.exec(p.raw)) {
          if (!m[0].length) {
            re.lastIndex++;
            continue;
          }
          const end = m.index + m[0].length;
          if (!o.wholeWords || isWordEdge(p.raw, m.index, end)) out.push([m.index, end]);
        }
        return out;
      },
    };
  }
  const needle = o.matchCase ? query.trim() : fold(query.trim());
  if (!needle) return { ok: true, find: () => [] };
  return {
    ok: true,
    find: (p) => {
      const hay = o.matchCase ? p.raw : p.folded;
      const out: [number, number][] = [];
      let from = 0;
      for (;;) {
        const at = hay.indexOf(needle, from);
        if (at < 0) break;
        const end = at + needle.length;
        if (!o.wholeWords || isWordEdge(hay, at, end)) out.push([at, end]);
        from = end;
      }
      return out;
    },
  };
}

export interface Found {
  hit: Hit;
  /** 0-based position of the page in the document */
  page: number;
  before: string;
  match: string;
  after: string;
}

export interface PageResult {
  found: Found[];
  /** the page has no text at all (a scan, for example) */
  empty: boolean;
}

const CTX_BEFORE = 36;
const CTX_AFTER = 60;
const MAX_MATCH = 80;

function snippet(raw: string, at: number, end: number) {
  let b0 = Math.max(0, at - CTX_BEFORE);
  // start on a word boundary when that costs little
  if (b0 > 0) {
    const sp = raw.indexOf(' ', b0);
    if (sp >= 0 && sp < at - 8) b0 = sp + 1;
  }
  let a1 = Math.min(raw.length, end + CTX_AFTER);
  if (a1 < raw.length) {
    const sp = raw.lastIndexOf(' ', a1);
    if (sp > end + 12) a1 = sp;
  }
  const tidy = (s: string) => s.replace(/\s+/g, ' ');
  const mEnd = Math.min(end, at + MAX_MATCH);
  const before = tidy(raw.slice(b0, at));
  return {
    before: (b0 > 0 ? '… ' : '') + before.trimStart(),
    match: tidy(raw.slice(at, mEnd)) + (mEnd < end ? '…' : ''),
    after: mEnd < end ? '' : tidy(raw.slice(end, a1)).trimEnd() + (a1 < raw.length ? ' …' : ''),
  };
}

/** Every match on one page, with the quads to highlight and a snippet for the list. */
export async function searchPage(p: PageRef, pageIndex: number, matcher: Extract<Matcher, { ok: true }>): Promise<PageResult> {
  const pt = await pageText(p);
  const found: Found[] = [];
  for (const [at, end] of matcher.find(pt)) {
    const quads: number[][] = [];
    for (const r of pt.runs) {
      if (r.start + r.len <= at) continue;
      if (r.start >= end) break;
      const a = Math.max(at, r.start) - r.start;
      const b = Math.min(end, r.start + r.len) - r.start;
      quads.push(quad(r, fraction(r, a), fraction(r, b)));
    }
    if (!quads.length) continue;
    let y = Infinity;
    for (let i = 0; i < 8; i += 2) y = Math.min(y, pt.toView(quads[0][i], quads[0][i + 1])[1]);
    found.push({ hit: { pageKey: p.key, quads, y }, page: pageIndex, ...snippet(pt.raw, at, end) });
  }
  return { found, empty: !pt.raw.trim() };
}
