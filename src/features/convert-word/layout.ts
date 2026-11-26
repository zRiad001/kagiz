// Rebuilds reading order from pdf.js text items: words -> line fragments -> blocks
// (recursive XY cut, so two columns are read one after the other, not interleaved)
// -> lines -> paragraphs. Shared by the Word and the table export.
import type { PDFPageProxy } from 'pdfjs-dist';

export interface Frag {
  text: string;
  /** viewport coordinates at scale 1 (points, y down); y is the baseline */
  x: number;
  y: number;
  w: number;
  /** font size in points */
  size: number;
  bold: boolean;
  italic: boolean;
}

export interface Line {
  frags: Frag[];
  x: number;
  y: number;
  right: number;
  size: number;
}

export interface Para {
  lines: Line[];
  size: number;
}

interface FontInfo {
  bold: boolean;
  italic: boolean;
}

type Mat = [number, number, number, number, number, number];
const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

const styleOf = (name: string, flags?: { bold?: boolean; black?: boolean; italic?: boolean }): FontInfo => ({
  bold: !!flags?.bold || !!flags?.black || /bold|black|heavy|semibold|demi/i.test(name),
  italic: !!flags?.italic || /italic|oblique/i.test(name),
});

/** Text items of a page as positioned word runs, with bold/italic taken from the font names. */
export async function pageFrags(proxy: PDFPageProxy, withStyles = true): Promise<{ frags: Frag[]; width: number; height: number }> {
  const viewport = proxy.getViewport({ scale: 1 });
  const tc = await proxy.getTextContent();
  const fonts = new Map<string, FontInfo>();
  if (withStyles) {
    // Loading the operator list puts the real font objects (with their names) in commonObjs.
    await proxy.getOperatorList();
    for (const it of tc.items) {
      if (!('fontName' in it) || fonts.has(it.fontName)) continue;
      let info: FontInfo = { bold: false, italic: false };
      try {
        if (proxy.commonObjs.has(it.fontName)) {
          const f = proxy.commonObjs.get(it.fontName) as { name?: string; bold?: boolean; black?: boolean; italic?: boolean };
          info = styleOf(f?.name ?? '', f);
        }
      } catch {
        /* font not available: plain text */
      }
      fonts.set(it.fontName, info);
    }
  }
  const frags: Frag[] = [];
  for (const it of tc.items) {
    if (!('str' in it) || !it.str.trim()) continue;
    const t = mul(viewport.transform as Mat, it.transform as Mat);
    const size = Math.hypot(t[2], t[3]) || it.height || 10;
    const scaleX = Math.hypot(t[0], t[1]) / (Math.hypot(it.transform[0], it.transform[1]) || 1);
    const st = fonts.get(it.fontName) ?? { bold: false, italic: false };
    // A leading space shifts the visible start; keep the text but trim the edges.
    frags.push({ text: it.str, x: t[4], y: t[5], w: it.width * scaleX, size, bold: st.bold, italic: st.italic });
  }
  return { frags, width: viewport.width, height: viewport.height };
}

const median = (xs: number[]) => {
  if (!xs.length) return 10;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Groups fragments sharing a baseline into lines, left to right. Gaps wider than `split` start a new line fragment. */
export function toLines(frags: Frag[], split = Infinity): Line[] {
  const sorted = [...frags].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: Frag[][] = [];
  for (const f of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - f.y) <= Math.max(2, 0.45 * Math.min(row[0].size, f.size))) row.push(f);
    else rows.push([f]);
  }
  const lines: Line[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let cur: Frag[] = [];
    const flush = () => {
      if (!cur.length) return;
      const last = cur[cur.length - 1];
      lines.push({ frags: cur, x: cur[0].x, y: median(cur.map((f) => f.y)), right: last.x + last.w, size: Math.max(...cur.map((f) => f.size)) });
      cur = [];
    };
    for (const f of row) {
      const prev = cur[cur.length - 1];
      if (prev && f.x - (prev.x + prev.w) > split * Math.max(prev.size, f.size)) flush();
      cur.push(f);
    }
    flush();
  }
  return lines;
}

interface Box {
  line: Line;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Biggest empty band along one axis among the boxes: [gapStart, gapEnd] or null. */
function gaps(boxes: Box[], axis: 'x' | 'y'): { at: number; size: number }[] {
  const iv = boxes.map((b) => (axis === 'x' ? [b.x0, b.x1] : [b.y0, b.y1])).sort((a, b) => a[0] - b[0]);
  const out: { at: number; size: number }[] = [];
  let end = iv[0][1];
  for (const [a, b] of iv.slice(1)) {
    if (a > end) out.push({ at: (a + end) / 2, size: a - end });
    end = Math.max(end, b);
  }
  return out;
}

/** Recursive XY cut: returns line groups in reading order (top to bottom, columns left to right). */
function xyCut(boxes: Box[], body: number, out: Line[][]) {
  if (boxes.length <= 1) {
    if (boxes.length) out.push(boxes.map((b) => b.line));
    return;
  }
  const gy = gaps(boxes, 'y');
  const cutRows = (min: number) => {
    const cuts = gy.filter((g) => g.size >= min).map((g) => g.at);
    if (!cuts.length) return false;
    let rest = boxes;
    for (const c of cuts) {
      xyCut(rest.filter((b) => b.y1 <= c), body, out);
      rest = rest.filter((b) => b.y1 > c);
    }
    xyCut(rest, body, out);
    return true;
  };
  // 1. Wide empty bands across the whole region separate sections (title, column area, footer).
  if (cutRows(2.2 * body)) return;
  // 2. A vertical gutter splits columns; each column is then read top to bottom.
  const gx = gaps(boxes, 'x').filter((g) => g.size >= Math.max(1.2 * body, 9));
  if (gx.length) {
    const best = gx.reduce((a, b) => (b.size > a.size ? b : a));
    xyCut(boxes.filter((b) => b.x1 <= best.at), body, out);
    xyCut(boxes.filter((b) => b.x1 > best.at), body, out);
    return;
  }
  // 3. Paragraph-sized gaps may reveal columns further down; ordinary line gaps never cut.
  if (cutRows(0.9 * body)) return;
  out.push(boxes.map((b) => b.line));
}

/** Body text size: the size most characters are set in. */
export function bodySize(frags: Frag[]): number {
  const hist = new Map<number, number>();
  for (const f of frags) {
    const k = Math.round(f.size * 2) / 2;
    hist.set(k, (hist.get(k) ?? 0) + f.text.length);
  }
  let best = 10;
  let n = -1;
  for (const [k, v] of hist) if (v > n) [best, n] = [k, v];
  return best;
}

/** Paragraphs of a page in reading order. */
export function paragraphs(frags: Frag[]): Para[] {
  if (!frags.length) return [];
  const body = bodySize(frags);
  // Gaps of more than ~2 spaces inside a row separate columns (or table cells).
  const lines = toLines(frags, 1.6);
  const boxes: Box[] = lines.map((l) => ({ line: l, x0: l.x, x1: l.right, y0: l.y - 0.8 * l.size, y1: l.y + 0.25 * l.size }));
  const groups: Line[][] = [];
  xyCut(boxes, body, groups);

  const paras: Para[] = [];
  for (const g of groups) {
    const ls = [...g].sort((a, b) => a.y - b.y || a.x - b.x);
    let cur: Line[] = [];
    const flush = () => {
      if (cur.length) paras.push({ lines: cur, size: median(cur.map((l) => l.size)) });
      cur = [];
    };
    for (const l of ls) {
      const prev = cur[cur.length - 1];
      if (prev) {
        const gap = l.y - prev.y;
        const sizeJump = Math.abs(l.size - prev.size) > 0.15 * Math.min(l.size, prev.size);
        const sameRow = Math.abs(gap) < 0.45 * l.size;
        if (!sameRow && (gap > 1.75 * Math.max(prev.size, l.size) || sizeJump)) flush();
      }
      cur.push(l);
    }
    flush();
  }
  return paras;
}

/** Joins the lines of a paragraph into runs of text, mending words hyphenated at line ends. */
export function paraRuns(p: Para): { text: string; bold: boolean; italic: boolean; size: number }[] {
  const runs: { text: string; bold: boolean; italic: boolean; size: number }[] = [];
  const push = (text: string, f: Frag) => {
    const last = runs[runs.length - 1];
    if (last && last.bold === f.bold && last.italic === f.italic && Math.abs(last.size - f.size) < 0.6) last.text += text;
    else runs.push({ text, bold: f.bold, italic: f.italic, size: f.size });
  };
  p.lines.forEach((line, li) => {
    line.frags.forEach((f, fi) => {
      let text = f.text;
      if (fi > 0) {
        const prev = line.frags[fi - 1];
        const gap = f.x - (prev.x + prev.w);
        if (gap > 0.15 * f.size && !/\s$/.test(prev.text) && !/^\s/.test(text)) text = ` ${text}`;
      }
      push(text, f);
    });
    if (li < p.lines.length - 1 && runs.length) {
      const last = runs[runs.length - 1];
      const next = p.lines[li + 1].frags[0]?.text ?? '';
      if (/[A-Za-zÀ-ž]-$/.test(last.text) && /^\s*[a-zà-ž]/.test(next)) last.text = last.text.slice(0, -1);
      else if (!/\s$/.test(last.text)) last.text += ' ';
    }
  });
  for (const r of runs) r.text = r.text.replace(/\s+/g, ' ');
  if (runs.length) {
    runs[0].text = runs[0].text.trimStart();
    runs[runs.length - 1].text = runs[runs.length - 1].text.trimEnd();
  }
  return runs.filter((r) => r.text);
}
