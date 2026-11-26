// Finds the pictures embedded in pages and gets each one out as a file: JPEG pictures
// exactly as they are stored (no re-encoding), every other kind decoded by pdf.js and
// written as PNG (transparency kept). A picture used on several pages is listed once.
import {
  concatTransformationMatrix,
  drawObject,
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  popGraphicsState,
  pushGraphicsState,
} from '@cantoo/pdf-lib';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { canvasToBytes, currentPdfBytes, openPdf, PDFDocument } from '../app';
import { scanPage } from '../edit-content/interp';

export interface Picture {
  id: string;
  ref: PDFRef;
  width: number;
  height: number;
  /** 'JPEG', 'JPEG 2000', 'Fax', 'JBIG2' or 'Flate' style label */
  kind: string;
  jpeg: boolean;
  /** 0-based pages it appears on */
  pages: number[];
  /** has a transparency mask */
  alpha: boolean;
}

export interface Found {
  doc: PDFDocument;
  pictures: Picture[];
  /** pictures stored inside the page content itself (inline images): not exported */
  inline: number;
}

const N = (s: string) => PDFName.of(s);
const num = (o: unknown) => (o instanceof PDFNumber ? o.asNumber() : 0);

function filters(dict: PDFDict, doc: PDFDocument): string[] {
  const f = dict.get(N('Filter'));
  const v = f instanceof PDFRef ? doc.context.lookup(f) : f;
  if (v instanceof PDFName) return [v.decodeText()];
  if (v instanceof PDFArray) return v.asArray().map((x) => (x instanceof PDFName ? x.decodeText() : ''));
  return [];
}

const KIND: Record<string, string> = { DCTDecode: 'JPEG', JPXDecode: 'JPEG 2000', CCITTFaxDecode: 'Fax', JBIG2Decode: 'JBIG2' };

/** Pictures drawn on `pages` (0-based) of the current document. */
export async function findPictures(pages: number[]): Promise<Found> {
  const doc = await PDFDocument.load(await currentPdfBytes(), { ignoreEncryption: true, updateMetadata: false });
  const byRef = new Map<string, Picture>();
  let inline = 0;
  for (const i of pages) {
    let scan;
    try {
      scan = scanPage(doc, i);
    } catch (e) {
      console.error('could not read page', i + 1, e);
      continue;
    }
    for (const im of scan.images) {
      if (im.inline || !im.ref) {
        inline++;
        continue;
      }
      const known = byRef.get(im.ref.tag);
      if (known) {
        if (!known.pages.includes(i)) known.pages.push(i);
        continue;
      }
      const obj = doc.context.lookup(im.ref);
      if (!(obj instanceof PDFRawStream)) continue;
      const d = obj.dict;
      const fs = filters(d, doc);
      const last = fs[fs.length - 1] ?? '';
      const jpeg = fs.length === 1 && last === 'DCTDecode';
      byRef.set(im.ref.tag, {
        id: im.ref.tag,
        ref: im.ref,
        width: num(d.lookup(N('Width'))),
        height: num(d.lookup(N('Height'))),
        kind: KIND[last] ?? (d.lookup(N('ImageMask'))?.toString() === 'true' ? 'Mask' : 'Bitmap'),
        jpeg,
        pages: [i],
        alpha: !!d.get(N('SMask')) || !!d.get(N('Mask')),
      });
    }
  }
  return { doc, pictures: [...byRef.values()], inline };
}

/**
 * Puts every picture on a page of its own (in a throwaway copy of the document), so
 * pdf.js can decode it whatever its encoding. Returns a renderer for picture n.
 */
export async function pictureRenderer(found: Found, list: Picture[]): Promise<{ render: (p: Picture, maxSide?: number) => Promise<HTMLCanvasElement>; close: () => void }> {
  const doc = found.doc;
  const first = doc.getPageCount();
  const pageOf = new Map<string, number>();
  for (const p of list) {
    const w = Math.max(1, p.width);
    const h = Math.max(1, p.height);
    const pg = doc.addPage([w, h]);
    const name = pg.node.newXObject('KgPic', p.ref);
    pg.pushOperators(pushGraphicsState(), concatTransformationMatrix(w, 0, 0, h, 0, 0), drawObject(name), popGraphicsState());
    pageOf.set(p.id, first + pageOf.size + 1);
  }
  const bytes = await doc.save({ useObjectStreams: false });
  // the copy has served its purpose: forget the added pages again
  for (let k = doc.getPageCount() - 1; k >= first; k--) doc.removePage(k);
  const pdf: PDFDocumentProxy = await openPdf(bytes);
  return {
    async render(p, maxSide) {
      const proxy = await pdf.getPage(pageOf.get(p.id)!);
      const scale = maxSide ? Math.min(1, maxSide / Math.max(p.width, p.height)) : 1;
      const vp = proxy.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d')!;
      await proxy.render({ canvas, canvasContext: ctx, viewport: vp, background: 'rgba(0,0,0,0)' }).promise;
      return canvas;
    },
    close: () => void pdf.loadingTask.destroy(),
  };
}

/** The picture as a file: the stored JPEG, or a PNG decoded by pdf.js. */
export async function pictureFile(found: Found, p: Picture, render: (p: Picture) => Promise<HTMLCanvasElement>): Promise<{ bytes: Uint8Array; ext: 'jpg' | 'png' }> {
  if (p.jpeg) {
    const obj = found.doc.context.lookup(p.ref);
    if (obj instanceof PDFRawStream) return { bytes: obj.contents, ext: 'jpg' };
  }
  return { bytes: await canvasToBytes(await render(p), 'image/png'), ext: 'png' };
}
