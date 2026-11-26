// Writes the bookmark tree into a pdf-lib document as an /Outlines dictionary
// (PDF 32000-1, 12.3.3). Used by the feature's saveFilter on a real Save.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFString, type PDFDocument, type PDFRef } from '@cantoo/pdf-lib';
import { state } from '../app';
import { pageOf } from './dest';
import type { BNode } from './store';

/** Entries shown when the parent is open (the /Count rule). */
function visible(n: BNode): number {
  return n.children.length + n.children.reduce((sum, c) => sum + (c.open ? visible(c) : 0), 0);
}

export function writeOutline(doc: PDFDocument, nodes: BNode[]) {
  const ctx = doc.context;
  const catalog = doc.catalog;
  if (!nodes.length) {
    catalog.delete(PDFName.of('Outlines'));
    return;
  }
  const pages = state().pages;
  const pdfPages = doc.getPages();
  const rootRef = ctx.nextRef();

  const writeLevel = (list: BNode[], parent: PDFRef): [PDFRef, PDFRef] => {
    const refs = list.map(() => ctx.nextRef());
    list.forEach((n, i) => {
      const d = ctx.obj({}) as PDFDict;
      d.set(PDFName.of('Title'), PDFHexString.fromText(n.title));
      d.set(PDFName.of('Parent'), parent);
      if (i > 0) d.set(PDFName.of('Prev'), refs[i - 1]);
      if (i < list.length - 1) d.set(PDFName.of('Next'), refs[i + 1]);
      if (n.children.length) {
        const [first, last] = writeLevel(n.children, refs[i]);
        d.set(PDFName.of('First'), first);
        d.set(PDFName.of('Last'), last);
        const c = visible(n);
        d.set(PDFName.of('Count'), PDFNumber.of(n.open ? c : -c));
      }
      const at = pageOf(n.target, pages);
      if (at >= 0 && pdfPages[at]) {
        const t = n.target!;
        const dest =
          t.top != null
            ? [pdfPages[at].ref, PDFName.of('XYZ'), t.left != null ? PDFNumber.of(t.left) : PDFNull, PDFNumber.of(t.top), PDFNull]
            : [pdfPages[at].ref, PDFName.of('Fit')];
        d.set(PDFName.of('Dest'), ctx.obj(dest) as PDFArray);
      } else if (n.url) {
        d.set(PDFName.of('A'), ctx.obj({ S: 'URI', URI: PDFString.of(n.url) }));
      }
      if (n.color) d.set(PDFName.of('C'), ctx.obj(n.color.map((v) => PDFNumber.of(Math.round(v * 1000) / 1000))));
      const flags = (n.italic ? 1 : 0) | (n.bold ? 2 : 0);
      if (flags) d.set(PDFName.of('F'), PDFNumber.of(flags));
      ctx.assign(refs[i], d);
    });
    return [refs[0], refs[refs.length - 1]];
  };

  const [first, last] = writeLevel(nodes, rootRef);
  const total = nodes.length + nodes.reduce((sum, n) => sum + (n.open ? visible(n) : 0), 0);
  ctx.assign(rootRef, ctx.obj({ Type: 'Outlines', First: first, Last: last, Count: total }));
  catalog.set(PDFName.of('Outlines'), rootRef);
}

export { needsWrite } from './store';
