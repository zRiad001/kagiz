import { PDFDocument, degrees } from '@cantoo/pdf-lib';
import type { Annot } from '../annot';
import { getSource, type PageRef } from '../doc';
import { features } from '../features/api';
import { writeAnnots } from './annotWrite';
import { loadFont } from './fonts';
import { arrangePages } from './pagetree';

const LOAD = { ignoreEncryption: true, updateMetadata: false } as const;

/** Builds new PDF bytes from the page list and the annotations made on those pages. */
export async function buildPdf(pages: PageRef[], annots: Annot[] = [], opts: { final?: boolean } = {}): Promise<Uint8Array> {
  if (!pages.length) throw new Error('empty document');
  // Features may rewrite a source first (form values) and touch the result last (encryption).
  const filters = features().flatMap((f) => (f.sourceFilter ? [f.sourceFilter] : []));
  const closers = opts.final ? features().flatMap((f) => (f.saveFilter?.active() ? [f.saveFilter] : [])) : [];
  const bytesOf = async (srcId: string): Promise<Uint8Array> => {
    const src = getSource(srcId);
    let bytes = src.bytes;
    for (const filter of filters) bytes = (await filter({ ...src, bytes })) ?? bytes;
    return bytes;
  };
  const finish = async (doc: PDFDocument) => {
    for (const c of closers) await c.apply(doc);
    return doc.save();
  };
  const keys = new Set(pages.map((p) => p.key));
  const marks = annots.filter((a) => keys.has(a.pageKey));
  // annotations with text are written with the embedded text font: make sure it is here
  if (marks.length) await loadFont();
  /** rotations and annotations, once the document's pages are in their final order */
  const dress = (doc: PDFDocument) =>
    pages.forEach((p, i) => {
      const pg = doc.getPage(i);
      if (p.rot) pg.setRotation(degrees((pg.getRotation().angle + p.rot) % 360));
      const mine = marks.filter((a) => a.pageKey === p.key);
      if (mine.length) writeAnnots(doc, pg, mine);
    });

  const first = pages[0].srcId;
  const oneSource = pages.every((p) => p.srcId === first);
  const noRepeats = new Set(pages.map((p) => p.index)).size === pages.length;

  // One source file, no page used twice: edit that file in place, so everything
  // that belongs to the document as a whole survives (bookmarks, form fields,
  // attachments, page labels, metadata).
  if (oneSource && noRepeats) {
    const src = getSource(first);
    const bytes = await bytesOf(first);
    const sameOrder = pages.length === src.pdf.numPages && pages.every((p, i) => p.index === i);
    const untouched = sameOrder && pages.every((p) => p.rot === 0);
    if (untouched && !marks.length && !closers.length) return bytes;
    let doc = await PDFDocument.load(bytes, LOAD);
    if (!sameOrder) {
      // Pages were deleted or moved: rewrite the page tree (deleted pages leave the
      // file for good), then reload so pdf-lib sees the pages in their new order.
      arrangePages(
        doc,
        pages.map((p) => p.index),
      );
      doc = await PDFDocument.load(await doc.save(), LOAD);
    }
    dress(doc);
    return finish(doc);
  }

  // General path (several files merged, or a page duplicated): pages are copied
  // into a fresh document. Document-level extras of the sources are not carried over.
  const out = await PDFDocument.create();
  const queues = new Map<string, ReturnType<PDFDocument['getPages']>>();
  for (const srcId of new Set(pages.map((p) => p.srcId))) {
    const srcDoc = await PDFDocument.load(await bytesOf(srcId), LOAD);
    const idx = pages.filter((p) => p.srcId === srcId).map((p) => p.index);
    queues.set(srcId, await out.copyPages(srcDoc, idx));
  }
  for (const p of pages) out.addPage(queues.get(p.srcId)!.shift()!);
  dress(out);
  return finish(out);
}
