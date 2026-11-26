// Reordering and deleting the pages of ONE document in place, by rewriting its page
// tree. Unlike copying pages into a new document, everything that hangs off the
// catalog survives: bookmarks, form fields, attachments, page labels, metadata.
// Deleted pages are then really removed from the file, not just unlinked.
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';

const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
const N = (s: string) => PDFName.of(s);

/**
 * Makes the document consist of exactly `order` (zero-based indexes into its
 * current pages, no index twice). pdf-lib's own page list of `doc` is stale
 * afterwards: serialise and load again before using page-level API on it.
 */
export function arrangePages(doc: PDFDocument, order: number[]) {
  const leaves = doc.getPages();
  const wanted = order.map((i) => leaves[i]);
  const keep = new Set(wanted.map((p) => p.ref.tag));
  const dead = new Set(leaves.filter((p) => !keep.has(p.ref.tag)).map((p) => p.ref.tag));

  // The tree becomes one flat list, so whatever a page inherited from a parent node moves onto the page.
  for (const pg of wanted) {
    for (const key of INHERITED) {
      if (pg.node.has(N(key))) continue;
      const v = pg.node.getInheritableAttribute(N(key));
      if (v) pg.node.set(N(key), v);
    }
  }
  const pagesRef = doc.catalog.get(N('Pages'));
  const tree = doc.catalog.Pages();
  tree.set(N('Kids'), doc.context.obj(wanted.map((p) => p.ref)));
  tree.set(N('Count'), PDFNumber.of(wanted.length));
  if (pagesRef) for (const pg of wanted) pg.node.set(N('Parent'), pagesRef);

  if (dead.size) {
    pruneFields(doc, dead);
    sweep(doc, dead);
  }
}

/** Form fields whose every widget sat on a deleted page go with it. */
function pruneFields(doc: PDFDocument, dead: Set<string>) {
  const form = doc.catalog.lookup(N('AcroForm'));
  if (!(form instanceof PDFDict)) return;
  const onDeadPage = (d: PDFDict) => {
    const p = d.get(N('P'));
    return p instanceof PDFRef && dead.has(p.tag);
  };
  // returns true when the node should be dropped from its parent
  const visit = (node: PDFObject | undefined, depth: number): boolean => {
    const d = node instanceof PDFRef ? doc.context.lookup(node) : node;
    if (!(d instanceof PDFDict) || depth > 40) return false;
    const kids = d.lookup(N('Kids'));
    if (kids instanceof PDFArray) {
      for (let i = kids.size() - 1; i >= 0; i--) if (visit(kids.get(i), depth + 1)) kids.remove(i);
      return kids.size() === 0;
    }
    return d.get(N('Subtype')) === N('Widget') && onDeadPage(d);
  };
  const fields = form.lookup(N('Fields'));
  if (fields instanceof PDFArray) {
    for (let i = fields.size() - 1; i >= 0; i--) if (visit(fields.get(i), 0)) fields.remove(i);
  }
}

/**
 * Deletes every object that can no longer be reached from the document root.
 * Pages in `dead` are never walked into, so a stray pointer to a deleted page
 * (a link target, a widget's /P) cannot keep that page's content in the file.
 */
export function sweep(doc: PDFDocument, dead: Set<string> = new Set()) {
  const ctx = doc.context;
  const seen = new Set<string>();
  const stack: (PDFObject | undefined)[] = [ctx.trailerInfo.Root, ctx.trailerInfo.Info, ctx.trailerInfo.Encrypt];
  while (stack.length) {
    const o = stack.pop();
    if (o instanceof PDFRef) {
      if (seen.has(o.tag) || dead.has(o.tag)) continue;
      seen.add(o.tag);
      stack.push(ctx.lookup(o));
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) stack.push(v);
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) stack.push(o.get(i));
    } else if (o instanceof PDFStream) {
      stack.push(o.dict);
    }
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.tag)) ctx.delete(ref);
}
