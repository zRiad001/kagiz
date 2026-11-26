// PDF destinations (bookmarks, links) -> a page of the open document.
// A destination points at a page of the SOURCE file; the user may since have
// reordered, deleted or duplicated pages, so we look the page up in the current list.
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { getSource, state, type PageRef } from '../app';
import { view } from '../view-modes/store';

/** Where a destination leads: page `index` of source `srcId`, optionally a spot on it (PDF user space). */
export interface Target {
  srcId: string;
  index: number;
  left?: number | null;
  top?: number | null;
  /** other names of the same page after the document was rebuilt (srcId, index) */
  alias?: [string, number][];
}

type RefLike = { num: number; gen: number };

/** Resolves a pdf.js destination (name or explicit array) of source `srcId`. */
export async function resolveDest(pdf: PDFDocumentProxy, srcId: string, dest: unknown): Promise<Target | null> {
  try {
    let arr = dest;
    if (typeof arr === 'string') arr = await pdf.getDestination(arr);
    if (!Array.isArray(arr) || !arr.length) return null;
    const ref = arr[0] as RefLike | number;
    let index: number;
    if (typeof ref === 'number') index = ref;
    else if (ref && typeof ref === 'object' && 'num' in ref) index = await pdf.getPageIndex(ref);
    else return null;
    if (!(index >= 0 && index < pdf.numPages)) return null;
    const kind = (arr[1] as { name?: string } | undefined)?.name;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    let left: number | null = null;
    let top: number | null = null;
    if (kind === 'XYZ') {
      left = num(arr[2]);
      top = num(arr[3]);
    } else if (kind === 'FitH' || kind === 'FitBH') {
      top = num(arr[2]);
    } else if (kind === 'FitR') {
      left = num(arr[2]);
      top = num(arr[5]);
    }
    return { srcId, index, left, top };
  } catch {
    return null;
  }
}

/** Position of the target page in the current page list, or -1 when that page was removed. */
export function pageOf(t: Target | null | undefined, pages: PageRef[] = state().pages): number {
  if (!t) return -1;
  const names: [string, number][] = [[t.srcId, t.index], ...(t.alias ?? [])];
  for (const [srcId, index] of names) {
    const i = pages.findIndex((p) => p.srcId === srcId && p.index === index);
    if (i >= 0) return i;
  }
  return -1;
}

/** Scrolls the viewer to a target. Returns false when its page is no longer in the document. */
export async function goToTarget(t: Target): Promise<boolean> {
  const s = state();
  const i = pageOf(t, s.pages);
  if (i < 0) return false;
  if (s.mode !== 'read') s.setMode('read');
  let y: number | undefined;
  if (t.top != null) {
    try {
      const p = s.pages[i];
      const proxy = await getSource(p.srcId).pdf.getPage(p.index + 1);
      const vp = proxy.getViewport({ scale: 1, rotation: (proxy.rotate + p.rot + view().rot) % 360 });
      const [, vy] = vp.convertToViewportPoint(t.left ?? 0, t.top);
      // The viewer puts a "y" spot 30% down the window (made for search hits);
      // a destination belongs at the top, with a little air above it.
      const h = document.querySelector('.mat')?.clientHeight ?? 0;
      const pxPerPt = (s.zoom * 96) / 72;
      y = vy < 24 ? undefined : vy + (h * 0.3 - 16) / pxPerPt;
    } catch {
      y = undefined;
    }
  }
  state().goTo(i, y);
  return true;
}
