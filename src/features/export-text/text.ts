// Plain text of a page as pdf.js extracts it. Shared by Export as text and by
// Show page text (ocr/TextViewer), with no UI attached.
import type { PDFDocumentProxy } from 'pdfjs-dist';

interface Run {
  str: string;
  hasEOL?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The text of one page, with line breaks where the lines of the page break. */
export async function pageText(pdf: PDFDocumentProxy, index: number): Promise<string> {
  const page = await pdf.getPage(index + 1);
  const content = await page.getTextContent();
  const runs: Run[] = [];
  for (const it of content.items) {
    if (!('str' in it)) continue;
    runs.push({ str: it.str, hasEOL: it.hasEOL, x: it.transform[4], y: it.transform[5], w: it.width, h: it.height || Math.abs(it.transform[3]) });
  }
  let out = '';
  let prev: Run | null = null;
  for (const r of runs) {
    if (prev) {
      const newLine = prev.hasEOL || Math.abs(r.y - prev.y) > Math.max(2, Math.min(prev.h, r.h || prev.h) * 0.5);
      if (newLine) {
        if (!out.endsWith('\n')) out += '\n';
      } else if (r.x - (prev.x + prev.w) > Math.max(1, prev.h * 0.15) && !out.endsWith(' ') && !r.str.startsWith(' ')) {
        out += ' ';
      }
    }
    out += r.str;
    if (r.hasEOL && !out.endsWith('\n')) out += '\n';
    prev = r;
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
