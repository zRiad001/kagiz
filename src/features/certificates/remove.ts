// Removes every signature field (signed or empty) and its widgets from a document.
import { PDFArray, PDFDict, PDFName, PDFRef, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';

export function removeSignatureFields(doc: PDFDocument): number {
  const ctx = doc.context;
  const acro = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  const fields = acro?.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (!acro || !fields) return 0;
  const widgetKeys = new Set<string>();
  let removed = 0;
  const dictOf = (o: PDFObject) => (o instanceof PDFRef ? ctx.lookup(o) : o);
  const isField = (o: PDFObject) => {
    const d = dictOf(o);
    return d instanceof PDFDict && d.has(PDFName.of('T'));
  };

  /** Removes signature fields from `list`; returns true when the list became empty. */
  const prune = (list: PDFArray, ft: string | undefined) => {
    for (let i = list.size() - 1; i >= 0; i--) {
      const item = list.get(i);
      const d = dictOf(item);
      if (!(d instanceof PDFDict)) continue;
      const myFt = d.lookupMaybe(PDFName.of('FT'), PDFName)?.asString().slice(1) ?? ft;
      const kids = d.lookupMaybe(PDFName.of('Kids'), PDFArray);
      const fieldKids = kids?.asArray().filter(isField) ?? [];
      if (kids && fieldKids.length) {
        if (prune(kids, myFt)) list.remove(i);
        continue;
      }
      if (myFt !== 'Sig') continue;
      const widgets = kids ? kids.asArray() : [item];
      for (const w of widgets) if (w instanceof PDFRef) widgetKeys.add(w.toString());
      list.remove(i);
      removed++;
    }
    return list.size() === 0;
  };
  prune(fields, undefined);

  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const a = annots.get(i);
      if (a instanceof PDFRef && widgetKeys.has(a.toString())) annots.remove(i);
    }
  }
  if (removed) {
    acro.delete(PDFName.of('SigFlags'));
    // certification and usage-rights entries refer to signatures that no longer exist
    doc.catalog.delete(PDFName.of('Perms'));
  }
  return removed;
}
