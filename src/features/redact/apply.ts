// Applying redactions. Every page that has marks is replaced by a picture of itself
// (existing annotations included) with the marks painted solid; the old page, its
// content, fonts and annotations are removed from the file, and so is every object
// that nothing refers to any more. Pages without marks are left as they are.
import {
  degrees,
  PDFArray,
  PDFDict,
  PDFName,
  PDFRef,
  PDFStream,
  type PDFDocument,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { canvasToBytes, openCurrentPdf, renderProxy, state, transformDocument } from '../app';
import type { Mark } from './store';

export const DPI = 220;
/** Largest picture we make of one page, in pixels (an A0 sheet at 220 dpi is ~75 million). */
const MAX_PIXELS = 40_000_000;

export interface ApplyOptions {
  color: 'black' | 'white';
  metadata: boolean;
}

/** Rewrites references: `swap` maps an old object to its replacement, `drop` lists objects to forget. */
function rewrite(doc: PDFDocument, swap: Map<PDFRef, PDFRef>, drop: Set<PDFRef>) {
  const fix = (o: PDFObject | undefined, seen: Set<PDFObject>) => {
    if (!o || seen.has(o)) return;
    if (o instanceof PDFStream) {
      fix(o.dict, seen);
      return;
    }
    seen.add(o);
    if (o instanceof PDFDict) {
      for (const [k, v] of o.entries()) {
        if (v instanceof PDFRef) {
          if (drop.has(v)) o.delete(k);
          else if (swap.has(v)) o.set(k, swap.get(v)!);
        } else fix(v, seen);
      }
    } else if (o instanceof PDFArray) {
      for (let i = o.size() - 1; i >= 0; i--) {
        const v = o.get(i);
        if (v instanceof PDFRef) {
          if (drop.has(v)) o.remove(i);
          else if (swap.has(v)) o.set(i, swap.get(v)!);
        } else fix(v, seen);
      }
    }
  };
  const seen = new Set<PDFObject>();
  for (const [, obj] of doc.context.enumerateIndirectObjects()) fix(obj, seen);
}

/** Drops form fields left without any widget. */
function pruneFields(doc: PDFDocument) {
  const acro = doc.catalog.lookup(PDFName.of('AcroForm'));
  if (!(acro instanceof PDFDict)) return;
  const walk = (arr: PDFArray) => {
    for (let i = arr.size() - 1; i >= 0; i--) {
      const d = arr.lookup(i);
      if (!(d instanceof PDFDict)) {
        arr.remove(i);
        continue;
      }
      const kids = d.lookup(PDFName.of('Kids'));
      if (kids instanceof PDFArray) {
        walk(kids);
        if (kids.size() === 0) arr.remove(i);
      }
    }
  };
  const fields = acro.lookup(PDFName.of('Fields'));
  if (fields instanceof PDFArray) walk(fields);
}

/** Deletes every object that cannot be reached from the trailer. */
export function collectGarbage(doc: PDFDocument): number {
  const ctx = doc.context;
  const seen = new Set<PDFRef>();
  const stack: PDFObject[] = [];
  const t = ctx.trailerInfo;
  for (const o of [t.Root, t.Info, t.Encrypt, t.ID]) if (o) stack.push(o as PDFObject);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue;
      seen.add(o);
      const v = ctx.lookup(o);
      if (v) stack.push(v);
    } else if (o instanceof PDFStream) {
      stack.push(o.dict);
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) stack.push(v);
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) stack.push(o.get(i));
    }
  }
  let n = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!seen.has(ref)) {
      ctx.delete(ref);
      n++;
    }
  }
  return n;
}

/** Applies all marks. Returns false when nothing was changed. */
export async function applyRedactions(marks: Mark[], opts: ApplyOptions): Promise<boolean> {
  const pages = state().pages;
  const byIndex = new Map<number, Mark[]>();
  pages.forEach((p, i) => {
    const mine = marks.filter((m) => m.pageKey === p.key);
    if (mine.length) byIndex.set(i, mine);
  });
  if (!byIndex.size) return false;

  return transformDocument('Applying redactions', async (doc, progress) => {
    const cur = await openCurrentPdf();
    try {
      if (cur.pdf.numPages !== doc.getPageCount()) throw new Error('the page count changed while redacting');
      const swap = new Map<PDFRef, PDFRef>();
      const drop = new Set<PDFRef>();
      let k = 0;
      for (const [i, list] of byIndex) {
        progress(`Redacting page ${++k} of ${byIndex.size}`);
        const proxy = await cur.pdf.getPage(i + 1);
        const [vx0, vy0, vx1, vy1] = proxy.view;
        const w = vx1 - vx0;
        const h = vy1 - vy0;
        let px = DPI / 72;
        if (w * h * px * px > MAX_PIXELS) px = Math.sqrt(MAX_PIXELS / (w * h));
        // Unrotated, so the picture lines up with user space; the page keeps its rotation.
        const canvas = await renderProxy(proxy, px, 0);
        const vp = proxy.getViewport({ scale: px, rotation: 0 });
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = opts.color === 'white' ? '#ffffff' : '#000000';
        for (const m of list) {
          const a = vp.convertToViewportPoint(m.rect[0], m.rect[1]);
          const b = vp.convertToViewportPoint(m.rect[2], m.rect[3]);
          // whole pixels, rounded outwards, plus one: no half-covered edge pixels
          const l = Math.floor(Math.min(a[0], b[0])) - 1;
          const t = Math.floor(Math.min(a[1], b[1])) - 1;
          const r = Math.ceil(Math.max(a[0], b[0])) + 1;
          const btm = Math.ceil(Math.max(a[1], b[1])) + 1;
          ctx.fillRect(l, t, r - l, btm - t);
        }
        const [png, jpg] = await Promise.all([canvasToBytes(canvas, 'image/png'), canvasToBytes(canvas, 'image/jpeg', 0.9)]);
        canvas.width = canvas.height = 1;
        const img = png.length <= jpg.length * 1.3 ? await doc.embedPng(png) : await doc.embedJpg(jpg);

        const old = doc.getPage(i);
        const rot = old.getRotation().angle;
        const annots = old.node.Annots();
        if (annots) for (let j = 0; j < annots.size(); j++) {
          const a = annots.get(j);
          if (a instanceof PDFRef) drop.add(a);
        }
        const oldRef = old.ref;
        doc.removePage(i);
        const page = doc.insertPage(i, [w, h]);
        page.drawImage(img, { x: 0, y: 0, width: w, height: h });
        if (rot) page.setRotation(degrees(rot));
        swap.set(oldRef, page.ref);
      }

      progress('Removing the old page content');
      // Links and bookmarks that pointed at an old page now point at its replacement;
      // anything that pointed at an annotation of an old page forgets it.
      rewrite(doc, swap, drop);
      pruneFields(doc);
      // Tags (structure tree) can carry the page's text as alternate text: drop them.
      doc.catalog.delete(PDFName.of('StructTreeRoot'));
      doc.catalog.delete(PDFName.of('MarkInfo'));
      if (opts.metadata) {
        doc.catalog.delete(PDFName.of('Metadata'));
        doc.context.trailerInfo.Info = undefined;
      }
      await doc.flush();
      collectGarbage(doc);
    } finally {
      cur.close();
    }
  });
}
