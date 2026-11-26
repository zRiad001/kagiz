// Groups the text pdf.js reads from a page into lines and paragraphs ("blocks"), and
// finds the text-showing operators that draw each block, deciding whether the block
// can be removed from the content stream exactly or only covered.
import type { PDFPageProxy } from 'pdfjs-dist';
import type { PageScan, TextShow } from './interp';

export type Pt = [number, number];

export interface Item {
  str: string;
  /** baseline origin in page space */
  o: Pt;
  dir: Pt;
  size: number;
  /** length along the baseline */
  w: number;
}

export interface Line {
  items: Item[];
  text: string;
  /** baseline origin of the first item */
  o: Pt;
  dir: Pt;
  size: number;
  /** extent along `dir` and baseline offset along the normal, in the block frame */
  a0: number;
  a1: number;
  b: number;
}

export interface Block {
  id: string;
  lines: Line[];
  text: string;
  dir: Pt;
  size: number;
  /** distance between baselines, 0 for a single line */
  gap: number;
  /** corners in page space (bottom-left, bottom-right, top-right, top-left of the text) */
  quad: Pt[];
  align: 'left' | 'center' | 'right';
}

export const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
export const normal = (d: Pt): Pt => [-d[1], d[0]];

/** Text items of a page, in page space. */
export async function readItems(proxy: PDFPageProxy): Promise<Item[]> {
  const tc = await proxy.getTextContent();
  const out: Item[] = [];
  for (const it of tc.items) {
    if (!('str' in it) || !it.str) continue;
    const t = it.transform as number[];
    const len = Math.hypot(t[0], t[1]) || 1;
    const size = Math.hypot(t[2], t[3]) || it.height || 1;
    out.push({ str: it.str, o: [t[4], t[5]], dir: [t[0] / len, t[1] / len], size, w: it.width });
  }
  return out;
}

const ASC = 0.92;
const DESC = 0.3;

/** Lines and paragraphs, top to bottom. */
export function makeBlocks(items: Item[]): Block[] {
  // cluster by direction
  const groups: { dir: Pt; items: Item[] }[] = [];
  for (const it of items) {
    const g = groups.find((x) => dot(x.dir, it.dir) > 0.999);
    if (g) g.items.push(it);
    else groups.push({ dir: it.dir, items: [it] });
  }
  const blocks: Block[] = [];
  let seq = 0;
  for (const g of groups) {
    const u = g.dir;
    const n = normal(u);
    const rows: { b: number; size: number; items: Item[] }[] = [];
    const sorted = [...g.items].sort((p, q) => dot(q.o, n) - dot(p.o, n));
    for (const it of sorted) {
      const b = dot(it.o, n);
      const row = rows.find((r) => Math.abs(r.b - b) < 0.3 * Math.min(r.size, it.size));
      if (row) {
        row.items.push(it);
        row.size = Math.max(row.size, it.size);
      } else rows.push({ b, size: it.size, items: [it] });
    }
    rows.sort((p, q) => q.b - p.b);
    // split rows into lines at wide gaps
    const lines: Line[] = [];
    for (const r of rows) {
      const its = [...r.items].sort((p, q) => dot(p.o, u) - dot(q.o, u));
      let cur: Item[] = [];
      let end = -Infinity;
      const flush = () => {
        if (!cur.length) return;
        const size = Math.max(...cur.map((i) => i.size));
        let text = '';
        let last = -Infinity;
        for (const i of cur) {
          const a = dot(i.o, u);
          if (text && a - last > 0.18 * size && !/\s$/.test(text) && !/^\s/.test(i.str)) text += ' ';
          text += i.str;
          last = a + i.w;
        }
        const a0 = dot(cur[0].o, u);
        const a1 = Math.max(...cur.filter((i) => i.str.trim()).map((i) => dot(i.o, u) + i.w));
        const base = cur.reduce((m, i) => (i.size >= m.size ? i : m), cur[0]);
        lines.push({ items: cur, text: text.replace(/\s+$/, ''), o: cur[0].o, dir: u, size, a0, a1, b: dot(base.o, n) });
        cur = [];
      };
      for (const it of its) {
        const a = dot(it.o, u);
        // pdf.js fills wide gaps with a space item; it must not glue two columns together
        const blank = !it.str.trim();
        if (blank) {
          if (cur.length) cur.push(it);
          continue;
        }
        if (cur.length && a - end > 1.6 * Math.max(it.size, r.size * 0.8)) {
          while (cur.length && !cur[cur.length - 1].str.trim()) cur.pop();
          flush();
        }
        cur.push(it);
        end = Math.max(end, a + it.w);
      }
      while (cur.length && !cur[cur.length - 1].str.trim()) cur.pop();
      flush();
    }
    // join lines into paragraphs
    const open: { lines: Line[]; gap: number }[] = [];
    for (const ln of lines) {
      if (!ln.text.trim()) continue;
      let best: (typeof open)[number] | null = null;
      let bestGap = Infinity;
      for (const bl of open) {
        const last = bl.lines[bl.lines.length - 1];
        const gap = last.b - ln.b;
        const size = last.size;
        if (Math.abs(ln.size / size - 1) > 0.15) continue;
        if (gap < 0.5 * size || gap > 1.75 * size) continue;
        if (bl.gap && Math.abs(gap - bl.gap) > 0.2 * size) continue;
        const a0 = Math.min(...bl.lines.map((l) => l.a0));
        const a1 = Math.max(...bl.lines.map((l) => l.a1));
        if (ln.a0 > a1 + size || ln.a1 < a0 - size) continue;
        if (gap < bestGap) {
          best = bl;
          bestGap = gap;
        }
      }
      if (best) {
        if (!best.gap) best.gap = bestGap;
        best.lines.push(ln);
      } else open.push({ lines: [ln], gap: 0 });
    }
    for (const bl of open) {
      const ls = bl.lines;
      const size = ls[0].size;
      const a0 = Math.min(...ls.map((l) => l.a0));
      const a1 = Math.max(...ls.map((l) => l.a1));
      const top = ls[0].b + ASC * Math.max(...ls.map((l) => l.size));
      const bottom = ls[ls.length - 1].b - DESC * ls[ls.length - 1].size;
      const P = (a: number, b: number): Pt => [u[0] * a + n[0] * b, u[1] * a + n[1] * b];
      let align: Block['align'] = 'left';
      if (ls.length >= 2) {
        const spread = (f: (l: Line) => number) => Math.max(...ls.map(f)) - Math.min(...ls.map(f));
        const tol = 0.4 * size;
        const left = spread((l) => l.a0);
        const right = spread((l) => l.a1);
        const mid = spread((l) => (l.a0 + l.a1) / 2);
        if (left > tol && right <= tol) align = 'right';
        else if (left > tol && mid <= tol) align = 'center';
      }
      blocks.push({
        id: `b${seq++}`,
        lines: ls,
        text: ls.map((l) => l.text).join('\n'),
        dir: u,
        size,
        gap: bl.gap,
        quad: [P(a0, bottom), P(a1, bottom), P(a1, top), P(a0, top)],
        align,
      });
    }
  }
  // reading order: top to bottom, then left to right (for upright text)
  const key = (b: Block) => b.quad[3];
  return blocks.sort((p, q) => key(q)[1] - key(p)[1] || key(p)[0] - key(q)[0]);
}

export interface Verdict {
  exact: boolean;
  /** the operators that draw the block (when exact: all of them) */
  ops: TextShow[];
  /** why it is not exact, in plain words ("its font ...") */
  why?: string;
  /** the block is invisible text (a text recognition layer) */
  invisible?: boolean;
}

/** Finds the operators that draw `block` and whether all of them can be removed. */
export function matchBlock(block: Block, scan: PageScan): Verdict {
  const u = block.dir;
  const n = normal(u);
  const tol = 0.35 * block.size;
  const a0 = Math.min(...block.lines.map((l) => l.a0));
  const a1 = Math.max(...block.lines.map((l) => l.a1));
  const bTop = block.lines[0].b + ASC * block.size;
  const bBottom = block.lines[block.lines.length - 1].b - DESC * block.size;
  const inside = (p: Pt) => {
    const a = dot(p, u);
    const b = dot(p, n);
    return a >= a0 - tol && a <= a1 + tol && b >= bBottom - tol && b <= bTop + tol;
  };
  const onLine = (p: Pt) => block.lines.some((l) => Math.abs(dot(p, n) - l.b) < 0.35 * l.size);

  const ops: TextShow[] = [];
  let spill = false;
  for (const t of scan.texts) {
    if (!t.glyphs || dot(t.dir, u) < 0.99) continue;
    const si = inside(t.start);
    const ei = inside(t.end);
    if (si && ei) ops.push(t);
    else if ((si || ei) && (onLine(t.start) || onLine(t.end))) spill = true;
  }
  if (!ops.length) return { exact: false, ops, why: 'Kagiz could not find this text in the page’s drawing instructions' };
  if (spill) return { exact: false, ops, why: 'the same instruction also draws text outside this block' };
  // every visible piece of the block must come from one of the operators found
  for (const ln of block.lines) {
    for (const it of ln.items) {
      if (!it.str.trim()) continue;
      const ia = dot(it.o, u);
      const ib = dot(it.o, n);
      const hit = ops.some((t) => {
        const sa = dot(t.start, u);
        const ea = dot(t.end, u);
        return Math.abs(dot(t.start, n) - ib) < 0.35 * it.size && ia >= Math.min(sa, ea) - tol && ia <= Math.max(sa, ea) + tol;
      });
      if (!hit) return { exact: false, ops, why: 'part of this text could not be matched to the page’s drawing instructions' };
    }
  }
  const bad = ops.find((t) => !t.removable);
  if (bad) return { exact: false, ops, why: bad.why };
  if (ops.every((t) => t.Tr === 3 || t.Tr === 7)) {
    return { exact: false, ops, invisible: true, why: 'this is invisible text from text recognition; the visible letters are part of a picture' };
  }
  return { exact: true, ops };
}
