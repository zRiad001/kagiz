// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
import { Layers } from 'lucide-react';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFStream, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, type PDFPage } from '@cantoo/pdf-lib';
import type { Feature } from '../api';
import { currentPdfBytes, notify, transformDocument, withBusy } from '../app';

const N = (s: string) => PDFName.of(s);

/** Annotations that are drawn on the page and can be flattened (links and pop-ups only point somewhere). */
function flattenable(doc: PDFDocument, page: PDFPage): { ref: PDFRef; dict: PDFDict; sub: string }[] {
  const out: { ref: PDFRef; dict: PDFDict; sub: string }[] = [];
  for (const ref of page.node.Annots()?.asArray() ?? []) {
    if (!(ref instanceof PDFRef)) continue;
    const dict = doc.context.lookup(ref);
    if (!(dict instanceof PDFDict)) continue;
    const sub = (dict.lookup(N('Subtype')) as PDFName | undefined)?.decodeText() ?? '';
    if (sub === 'Link' || sub === 'Popup') continue;
    out.push({ ref, dict, sub });
  }
  return out;
}

/** The appearance stream (as a reference) to draw for an annotation, or null when it has none. */
function appearanceOf(doc: PDFDocument, dict: PDFDict): PDFRef | null {
  const ap = dict.lookup(N('AP'));
  if (!(ap instanceof PDFDict)) return null;
  const normal = ap.get(N('N'));
  const target = doc.context.lookup(normal);
  if (target instanceof PDFStream) return normal instanceof PDFRef ? normal : null;
  if (target instanceof PDFDict) {
    const state = dict.lookup(N('AS'));
    const pick = state instanceof PDFName ? target.get(state) : target.values()[0];
    return pick instanceof PDFRef && doc.context.lookup(pick) instanceof PDFStream ? pick : null;
  }
  return null;
}

const numbers = (doc: PDFDocument, a: unknown, fallback: number[]): number[] => {
  if (!(a instanceof PDFArray)) return fallback;
  const v = a.asArray().map((x) => doc.context.lookup(x));
  return v.every((x) => x instanceof PDFNumber) ? v.map((x) => (x as PDFNumber).asNumber()) : fallback;
};

function count(doc: PDFDocument): { marks: number; fields: number } {
  let marks = 0;
  let fields = 0;
  for (const page of doc.getPages()) {
    for (const a of flattenable(doc, page)) {
      if (a.sub === 'Widget') fields++;
      else if (appearanceOf(doc, a.dict)) marks++;
    }
  }
  return { marks, fields };
}

function flatten(doc: PDFDocument) {
  // form fields first: pdf-lib refreshes their look, then draws them into the page
  const acro = doc.catalog.lookupMaybe(N('AcroForm'), PDFDict);
  if (acro) {
    try {
      doc.getForm().flatten();
    } catch {
      try {
        doc.getForm().flatten({ updateFieldAppearances: false });
      } catch (e) {
        console.warn('form fields could not be flattened as a whole', e);
      }
    }
  }
  // everything else that has an appearance (highlights, drawings, notes, stamps...)
  doc.getPages().forEach((page) => {
    const drawn: PDFRef[] = [];
    const ops: (() => void)[] = [];
    for (const a of flattenable(doc, page)) {
      const flags = (doc.context.lookup(a.dict.get(N('F'))) as PDFNumber | undefined)?.asNumber() ?? 0;
      const ap = appearanceOf(doc, a.dict);
      if (!ap) continue;
      drawn.push(a.ref);
      if (flags & (2 | 32)) continue; // hidden: nothing to draw, but it goes away too
      const form = doc.context.lookup(ap) as PDFStream;
      const bbox = numbers(doc, form.dict.lookup(N('BBox')), [0, 0, 1, 1]);
      const m = numbers(doc, form.dict.lookup(N('Matrix')), [1, 0, 0, 1, 0, 0]);
      const rect = numbers(doc, a.dict.lookup(N('Rect')), [0, 0, 0, 0]);
      // where the form's box lands after its own matrix, then fit that onto the annotation rectangle
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [x, y] of [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[0], bbox[3]], [bbox[2], bbox[3]]]) {
        xs.push(m[0] * x + m[2] * y + m[4]);
        ys.push(m[1] * x + m[3] * y + m[5]);
      }
      const bx = Math.min(...xs);
      const by = Math.min(...ys);
      const bw = Math.max(...xs) - bx || 1;
      const bh = Math.max(...ys) - by || 1;
      const rx = Math.min(rect[0], rect[2]);
      const ry = Math.min(rect[1], rect[3]);
      const sx = (Math.abs(rect[2] - rect[0]) || bw) / bw;
      const sy = (Math.abs(rect[3] - rect[1]) || bh) / bh;
      const name = page.node.newXObject('Flat', ap);
      ops.push(() => page.pushOperators(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, sy, rx - bx * sx, ry - by * sy), drawObject(name), popGraphicsState()));
    }
    if (!drawn.length) return;
    if (ops.length) {
      page.node.normalize();
      page.node.wrapContentStreams(doc.context.register(doc.context.stream('q\n')), doc.context.register(doc.context.stream('Q\n')));
      (page as unknown as { getContentStream(use: boolean): unknown }).getContentStream(false);
      ops.forEach((f) => f());
    }
    // take the flattened annotations (and their pop-ups) off the page
    const list = page.node.Annots()!;
    const gone = new Set(drawn.map((r) => r.toString()));
    for (let i = list.size() - 1; i >= 0; i--) {
      const ref = list.get(i);
      const d = doc.context.lookup(ref);
      const parent = d instanceof PDFDict ? d.get(N('Parent')) : undefined;
      if ((ref instanceof PDFRef && gone.has(ref.toString())) || (parent instanceof PDFRef && gone.has(parent.toString()))) list.remove(i);
    }
  });
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const feature: Feature = {
  id: 'flatten',
  commands: [
    {
      id: 'flatten.all',
      title: 'Make annotations and form fields part of the page (flatten)',
      description: 'Make comments, markup and form fields part of the page so they cannot be edited',
      group: 'review',
      icon: Layers,
      keywords: 'bake lock print merge form fields comments markup',
      run: async () => {
        const found = await withBusy('Looking at the document', async () => count(await PDFDocument.load(await currentPdfBytes(), { ignoreEncryption: true, updateMetadata: false })));
        if (!found) return;
        const parts = [found.marks ? plural(found.marks, 'comment or mark', 'comments and marks') : '', found.fields ? plural(found.fields, 'form field', 'form fields') : ''].filter(Boolean);
        if (!parts.length) return notify('There are no annotations or form fields to make part of the page');
        const done = await transformDocument('Flattening', flatten);
        if (done) notify('Annotations and form fields are now part of the page. Ctrl+Z undoes this');
      },
    },
  ],
};

export default feature;
