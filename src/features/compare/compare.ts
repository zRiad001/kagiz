// Word-level comparison of two PDFs, page by page.
import { diffWords } from 'diff';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { pageFrags, paragraphs, paraRuns } from '../convert-word/layout';

/** One piece of a page's text: unchanged, only in the other file, or only in this one. */
export interface Piece {
  kind: 'same' | 'other' | 'this';
  text: string;
}

export interface PageDiff {
  /** zero-based page index (same number in both files) */
  index: number;
  /** words only in this document / only in the other one */
  inThis: number;
  inOther: number;
  /** page exists in only one of the files */
  only?: 'this' | 'other';
  pieces: Piece[];
}

export interface Comparison {
  otherName: string;
  thisName: string;
  thisPages: number;
  otherPages: number;
  pages: PageDiff[];
}

/** The text of a page in reading order, one paragraph per line. */
export async function pageText(pdf: PDFDocumentProxy, index: number): Promise<string> {
  const { frags } = await pageFrags(await pdf.getPage(index + 1), false);
  return paragraphs(frags)
    .map((p) =>
      paraRuns(p)
        .map((r) => r.text)
        .join(''),
    )
    .join('\n');
}

const words = (s: string) => s.match(/\S+/g)?.length ?? 0;

export function diffPage(index: number, other: string, mine: string): PageDiff {
  const pieces: Piece[] = diffWords(other, mine).map((c) => ({
    kind: c.added ? 'this' : c.removed ? 'other' : 'same',
    text: c.value,
  }));
  let inThis = 0;
  let inOther = 0;
  for (const p of pieces) {
    if (p.kind === 'this') inThis += words(p.text);
    else if (p.kind === 'other') inOther += words(p.text);
  }
  return { index, inThis, inOther, pieces };
}

export interface Hunk {
  pieces: Piece[];
}

/** Groups the changes of a page into short excerpts with a few words of context around each. */
export function hunks(pieces: Piece[], context = 6): Hunk[] {
  const out: Hunk[] = [];
  let cur: Piece[] | null = null;
  const tail = (s: string) => {
    const m = s.match(new RegExp(`(?:\\S+\\s+){0,${context}}\\S*\\s*$`));
    const t = m ? m[0] : s;
    return t.length < s.length ? `… ${t.trimStart()}` : t;
  };
  const head = (s: string) => {
    const m = s.match(new RegExp(`^\\s*\\S*(?:\\s+\\S+){0,${context}}`));
    const h = m ? m[0] : s;
    return h.length < s.length ? `${h} …` : h;
  };
  pieces.forEach((p, i) => {
    if (p.kind !== 'same') {
      if (!cur) {
        cur = [];
        const before = pieces[i - 1];
        if (before?.kind === 'same') cur.push({ kind: 'same', text: tail(before.text) });
        out.push({ pieces: cur });
      }
      cur.push(p);
      return;
    }
    if (!cur) return;
    // A short unchanged stretch keeps two changes in one excerpt.
    if (words(p.text) <= context * 2 && pieces.slice(i + 1).some((q) => q.kind !== 'same')) {
      cur.push(p);
      return;
    }
    cur.push({ kind: 'same', text: head(p.text) });
    cur = null;
  });
  return out;
}

/** Plain-text report for saving. */
export function reportText(c: Comparison): string {
  const lines: string[] = [];
  const changed = c.pages.filter((p) => p.inThis || p.inOther || p.only);
  const sumThis = c.pages.reduce((n, p) => n + p.inThis, 0);
  const sumOther = c.pages.reduce((n, p) => n + p.inOther, 0);
  lines.push('Comparison report');
  lines.push(`This document: ${c.thisName} (${c.thisPages} pages)`);
  lines.push(`Compared with: ${c.otherName} (${c.otherPages} pages)`);
  lines.push(`Date: ${new Date().toLocaleString()}`);
  lines.push('');
  lines.push(`${changed.length} of ${Math.max(c.thisPages, c.otherPages)} pages differ.`);
  lines.push(`${sumThis} words only in this document (marked +), ${sumOther} words only in the other file (marked -).`);
  for (const p of changed) {
    lines.push('');
    if (p.only === 'this') lines.push(`Page ${p.index + 1}: only in this document (${p.inThis} words)`);
    else if (p.only === 'other') lines.push(`Page ${p.index + 1}: only in the other file (${p.inOther} words)`);
    else lines.push(`Page ${p.index + 1}: +${p.inThis} words, -${p.inOther} words`);
    if (p.only) continue;
    for (const h of hunks(p.pieces)) {
      const flat = (s: string) => s.replace(/\s+/g, ' ');
      const mark = (x: Piece) => {
        const t = flat(x.text);
        const body = x.kind === 'this' ? `[+${t.trim()}+]` : `[-${t.trim()}-]`;
        return `${/^ /.test(t) ? ' ' : ''}${body}${/ $/.test(t) && t.trim() ? ' ' : ''}`;
      };
      const ctx = h.pieces.map((x) => (x.kind === 'same' ? flat(x.text) : mark(x))).join('');
      lines.push(`  ${ctx.trim()}`);
    }
  }
  lines.push('');
  return lines.join('\r\n');
}
