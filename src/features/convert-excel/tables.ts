// Finds simple tables: runs of text rows whose cells line up in shared columns.
import type { PDFPageProxy } from 'pdfjs-dist';
import { pageFrags, toLines, type Line } from '../convert-word/layout';

export interface Table {
  /** zero-based page index */
  page: number;
  rows: string[][];
}

const cellText = (l: Line) =>
  l.frags
    .map((f, i) => {
      const prev = l.frags[i - 1];
      return prev && f.x - (prev.x + prev.w) > 0.15 * f.size && !/\s$/.test(prev.text) ? ` ${f.text}` : f.text;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

/** Column intervals: the stretches between x positions that no cell of these rows covers. */
function columnsOf(rows: Line[][]): [number, number][] {
  const iv = rows
    .flat()
    .map((c) => [c.x, c.right] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const cols: [number, number][] = [];
  for (const [a, b] of iv) {
    const last = cols[cols.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else cols.push([a, b]);
  }
  return cols;
}

const colOf = (cols: [number, number][], c: Line) => {
  const mid = (c.x + c.right) / 2;
  return cols.findIndex(([a, b]) => mid >= a - 1 && mid <= b + 1);
};

/** Tables on one page. */
export async function findTables(proxy: PDFPageProxy, page: number): Promise<Table[]> {
  const { frags } = await pageFrags(proxy, false);
  if (!frags.length) return [];
  // Cells: pieces of a row separated by more than about one character width.
  const cells = toLines(frags, 0.9);
  const rows: Line[][] = [];
  for (const c of [...cells].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - c.y) <= 0.5 * Math.min(row[0].size, c.size)) row.push(c);
    else rows.push([c]);
  }
  rows.forEach((r) => r.sort((a, b) => a.x - b.x));

  const tables: Table[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].length < 2) {
      i++;
      continue;
    }
    // Grow a block of rows that are close together and keep at least two columns.
    let block: Line[][] = [rows[i]];
    let j = i + 1;
    for (; j < rows.length; j++) {
      const prev = block[block.length - 1];
      const gap = rows[j][0].y - prev[0].y;
      if (gap > 2.6 * Math.max(prev[0].size, rows[j][0].size)) break;
      const multi = block.filter((r) => r.length >= 2);
      if (rows[j].length >= 2) {
        const cols = columnsOf([...multi, rows[j]]);
        if (cols.length < 2) break;
        block.push(rows[j]);
      } else {
        // A row with one cell stays in the table only if that cell sits inside one column.
        const cols = columnsOf(multi);
        if (cols.length < 2 || colOf(cols, rows[j][0]) < 0 || rows[j][0].right - rows[j][0].x > 1.5 * (cols[colOf(cols, rows[j][0])][1] - cols[colOf(cols, rows[j][0])][0])) break;
        block.push(rows[j]);
      }
    }
    // Trailing single-cell rows are more likely text after the table.
    while (block.length && block[block.length - 1].length < 2) block = block.slice(0, -1);
    const multi = block.filter((r) => r.length >= 2);
    const cols = columnsOf(multi);
    // Long cells mean running text set in columns (a two-column page), not a table.
    const cellsInBlock = block.flat();
    const avgLen = cellsInBlock.reduce((n, c) => n + cellText(c).length, 0) / Math.max(1, cellsInBlock.length);
    if (multi.length >= 3 && cols.length >= 2 && avgLen <= 40) {
      const out = block.map((r) => {
        const row = Array.from({ length: cols.length }, () => '');
        for (const c of r) {
          const k = Math.max(0, colOf(cols, c));
          row[k] = row[k] ? `${row[k]} ${cellText(c)}` : cellText(c);
        }
        return row;
      });
      tables.push({ page, rows: out });
      i = i + block.length;
    } else {
      i++;
    }
  }
  return tables;
}

const field = (s: string, sep: string) => (/["\r\n]/.test(s) || s.includes(sep) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** CSV text (no BOM). Tables are separated by an empty row; `titles` adds a "Page 3, table 1" row before each. */
export function toCsv(tables: Table[], sep: ',' | ';', titles: boolean): string {
  const lines: string[] = [];
  const perPage = new Map<number, number>();
  tables.forEach((t, i) => {
    if (i > 0) lines.push('');
    const n = (perPage.get(t.page) ?? 0) + 1;
    perPage.set(t.page, n);
    if (titles) lines.push(field(`Page ${t.page + 1}, table ${n}`, sep));
    for (const r of t.rows) lines.push(r.map((c) => field(c, sep)).join(sep));
  });
  return `${lines.join('\r\n')}\r\n`;
}
