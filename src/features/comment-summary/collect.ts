// Every annotation of the document as plain rows: the session's own (state().annots)
// and the ones already in the file (read with pdf.js), grouped by page.
import { rgb, type PDFDocument, type PDFFont } from '@cantoo/pdf-lib';
import { bounds, labelOf, pointsOf, type Annot } from '../../annot';
import { embedUnicodeFont } from '../../engine/fonts';
import { docBaseName, getSource, state, type PageRef } from '../app';

export interface Row {
  /** 1-based page number */
  page: number;
  type: string;
  author: string;
  /** ISO date when known */
  date: string;
  /** note text, text box text, stamp name */
  text: string;
  /** the marked words of a highlight / underline / strikethrough */
  marked: string;
  /** top of the annotation on the page (points, PDF space) for ordering */
  top: number;
  /** true for annotations made in this session */
  session: boolean;
}

const SKIP = new Set(['Link', 'Widget', 'Popup']);

const SUBTYPE_LABEL: Record<string, string> = {
  Text: 'Note',
  FreeText: 'Text box',
  Highlight: 'Highlight',
  Underline: 'Underline',
  StrikeOut: 'Strikethrough',
  Squiggly: 'Squiggly underline',
  Ink: 'Pen drawing',
  Square: 'Rectangle',
  Circle: 'Ellipse',
  Line: 'Line',
  Polygon: 'Polygon',
  PolyLine: 'Polyline',
  Stamp: 'Stamp',
  Caret: 'Insert text',
  FileAttachment: 'Attached file',
  Sound: 'Sound',
  Redact: 'Redaction mark',
};

/** "D:20240131120000+01'00'" -> "2024-01-31 12:00" */
function pdfDate(s: unknown): string {
  const m = /^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(String(s ?? ''));
  if (!m) return '';
  const [, y, mo = '01', d = '01', h, mi] = m;
  return h ? `${y}-${mo}-${d} ${h}:${mi ?? '00'}` : `${y}-${mo}-${d}`;
}

const tidy = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();

function sessionRow(a: Annot, page: number): Row {
  let top = 0;
  try {
    top = bounds(pointsOf(a))[3];
  } catch {
    top = 0;
  }
  return {
    page,
    type: labelOf(a),
    author: '',
    date: '',
    text: tidy(a.text ?? ''),
    marked: a.excerpt ?? '',
    top,
    session: true,
  };
}

async function fileRows(p: PageRef, page: number): Promise<Row[]> {
  try {
    const proxy = await getSource(p.srcId).pdf.getPage(p.index + 1);
    const list = (await proxy.getAnnotations({ intent: 'display' })) as Record<string, unknown>[];
    return list
      .filter((a) => !SKIP.has(String(a.subtype)))
      .map((a) => {
        const rect = (a.rect as number[]) ?? [0, 0, 0, 0];
        const contents = (a.contentsObj as { str?: string } | undefined)?.str ?? (a.contents as string | undefined) ?? '';
        const author = (a.titleObj as { str?: string } | undefined)?.str ?? '';
        const sub = String(a.subtype);
        return {
          page,
          type: SUBTYPE_LABEL[sub] ?? sub,
          author,
          date: pdfDate(a.modificationDate ?? a.creationDate),
          text: tidy(contents),
          marked: '',
          top: Math.max(rect[1] ?? 0, rect[3] ?? 0),
          session: false,
        };
      });
  } catch (e) {
    console.error('could not read the annotations of page', page, e);
    return [];
  }
}

/** All rows, by page, top to bottom. */
export async function collectRows(): Promise<Row[]> {
  const s = state();
  const index = new Map(s.pages.map((p, i) => [p.key, i]));
  const rows: Row[] = [];
  for (const a of s.annots) {
    const i = index.get(a.pageKey);
    if (i !== undefined) rows.push(sessionRow(a, i + 1));
  }
  const files = await Promise.all(s.pages.map((p, i) => fileRows(p, i + 1)));
  for (const f of files) rows.push(...f);
  return rows.sort((a, b) => a.page - b.page || b.top - a.top);
}

/* ---------- the three outputs ---------- */

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function headline(rows: Row[]): string {
  const pages = new Set(rows.map((r) => r.page)).size;
  return `${count(rows.length, 'comment')} on ${count(pages, 'page')}`;
}

const byPage = (rows: Row[]) => {
  const m = new Map<number, Row[]>();
  for (const r of rows) m.set(r.page, [...(m.get(r.page) ?? []), r]);
  return m;
};

const meta = (r: Row) => [r.type, r.author, r.date].filter(Boolean).join(' · ');

export function toText(rows: Row[], name = docBaseName()): string {
  const out: string[] = [`Comments in ${name}`, headline(rows), ''];
  for (const [page, list] of byPage(rows)) {
    out.push(`Page ${page}`);
    for (const r of list) {
      out.push(`  ${meta(r)}`);
      if (r.marked) out.push(`    “${r.marked}”`);
      for (const line of r.text.split('\n')) if (line.trim()) out.push(`    ${line}`);
    }
    out.push('');
  }
  return out.join('\r\n');
}

const cell = (v: string | number) => {
  const s = String(v);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(rows: Row[]): string {
  const head = ['Page', 'Type', 'Author', 'Date', 'Text', 'Marked text'];
  return [head, ...rows.map((r) => [r.page, r.type, r.author, r.date, r.text, r.marked])].map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** UTF-8 with a byte order mark, so Excel reads accents correctly. */
export function utf8Bom(text: string): Uint8Array {
  const body = new TextEncoder().encode(text);
  const out = new Uint8Array(body.length + 3);
  out.set([0xef, 0xbb, 0xbf], 0);
  out.set(body, 3);
  return out;
}

/** Breaks `text` into lines no wider than `width` points. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      // a single word longer than the line is cut where it must be
      let w = word;
      while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
        let k = w.length - 1;
        while (k > 1 && font.widthOfTextAtSize(w.slice(0, k), size) > width) k--;
        lines.push(w.slice(0, k));
        w = w.slice(k);
      }
      line = w;
    }
    lines.push(line);
  }
  return lines;
}

/** Appends summary pages (A4) at the end of `doc`. Returns how many pages were added. */
export async function appendSummary(doc: PDFDocument, rows: Row[], name = docBaseName()): Promise<number> {
  const font = await embedUnicodeFont(doc);
  const W = 595.28;
  const H = 841.89;
  const M = 56;
  const ink = rgb(0.1, 0.11, 0.11);
  const soft = rgb(0.42, 0.46, 0.45);
  const textW = W - 2 * M;
  let added = 0;
  let page = doc.addPage([W, H]);
  added++;
  let y = H - M;
  const ensure = (h: number) => {
    if (y - h >= M) return;
    page = doc.addPage([W, H]);
    added++;
    y = H - M;
  };
  const line = (s: string, size: number, color = ink, indent = 0, gap = 1.35) => {
    ensure(size * gap);
    y -= size;
    if (s) page.drawText(s, { x: M + indent, y, size, font, color });
    y -= size * (gap - 1);
  };
  line('Comment summary', 20);
  y -= 4;
  line(`${name} · ${headline(rows)}`, 10, soft);
  y -= 14;
  for (const [pg, list] of byPage(rows)) {
    ensure(40);
    line(`Page ${pg}`, 13);
    y -= 2;
    for (const r of list) {
      const body = [...(r.marked ? [`“${r.marked}”`] : []), ...(r.text ? [r.text] : [])].join('\n');
      const lines = body ? wrap(body, font, 10.5, textW - 14) : [];
      ensure(14 + Math.min(lines.length, 3) * 14);
      line(meta(r), 9.5, soft, 14);
      for (const l of lines) line(l, 10.5, ink, 14);
      y -= 8;
    }
    y -= 8;
  }
  return added;
}
