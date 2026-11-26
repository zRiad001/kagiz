// Adding, removing and saving embedded files.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFRef, PDFString, type PDFDocument } from '@cantoo/pdf-lib';
import { docBaseName, getSource, notify, pickFiles, saveFile, saveFiles, transformDocument } from '../app';
import { cleanName, reload, useAttachments, type Attached } from './store';

const ANY_FILE = { description: 'Any file', extensions: ['*'] };

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  html: 'text/html',
  xml: 'application/xml',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

const extOf = (name: string) => (name.match(/\.([^.]+)$/)?.[1] ?? '').toLowerCase();

export function formatSize(n: number | null): string {
  if (n === null) return 'unknown size';
  if (n < 1024) return `${n} byte${n === 1 ? '' : 's'}`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** name, name (2), name (3)... until it is not in `taken` (compared without case). */
function uniqueName(name: string, taken: Set<string>): string {
  const lower = (s: string) => s.toLowerCase();
  if (!taken.has(lower(name))) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!taken.has(lower(candidate))) return candidate;
  }
}

/* ---------- reading ---------- */

async function contentOf(a: Attached): Promise<Uint8Array | null> {
  return getSource(a.srcId).pdf.getAttachmentContent(a.key);
}

/* ---------- saving ---------- */

export async function saveOne(a: Attached) {
  try {
    const bytes = await contentOf(a);
    if (!bytes) throw new Error('empty');
    const ext = extOf(a.name);
    const done = await saveFile({
      suggestedName: a.name,
      bytes,
      kind: { description: ext ? `${ext.toUpperCase()} file` : 'File', extensions: [ext || '*'] },
    });
    if (done) notify(`Saved ${a.name}`);
  } catch (e) {
    console.error(e);
    notify(`${a.name} could not be read from the document, so it was not saved.`, 'error');
  }
}

export async function saveAll(items: Attached[]) {
  const taken = new Set<string>();
  const files: { name: string; bytes: Uint8Array }[] = [];
  let missed = 0;
  for (const a of items) {
    try {
      const bytes = await contentOf(a);
      if (!bytes) throw new Error('empty');
      const name = uniqueName(a.name, taken);
      taken.add(name.toLowerCase());
      files.push({ name, bytes });
    } catch (e) {
      console.error(e);
      missed++;
    }
  }
  if (!files.length) {
    notify('None of the attachments could be read from the document.', 'error');
    return;
  }
  if (await saveFiles(files, `${docBaseName()} attachments`)) {
    notify(`Saved ${files.length} attachment${files.length === 1 ? '' : 's'}` + (missed ? `. ${missed} could not be read.` : ''));
  }
}

/* ---------- adding ---------- */

export async function attachBytes(files: { name: string; bytes: Uint8Array }[]): Promise<boolean> {
  if (!files.length) return false;
  const ok = await transformDocument('Attaching files', async (doc) => {
    const taken = new Set(embeddedNames(doc).map((n) => n.toLowerCase()));
    for (const f of files) {
      const name = uniqueName(cleanName(f.name), taken);
      taken.add(name.toLowerCase());
      const now = new Date();
      await doc.attach(f.bytes, name, {
        mimeType: MIME[extOf(name)] ?? 'application/octet-stream',
        creationDate: now,
        modificationDate: now,
      });
    }
  });
  if (ok) {
    await reload();
    useAttachments.setState({ selected: null });
    notify(files.length === 1 ? `Attached ${cleanName(files[0].name)}` : `Attached ${files.length} files`);
  }
  return ok;
}

export async function attachFiles(): Promise<boolean> {
  const picked = await pickFiles(ANY_FILE, true);
  if (!picked.length) return false;
  const empty = picked.filter((f) => !f.bytes.length);
  if (empty.length) notify(`${empty.map((f) => f.name).join(', ')} is empty and was not attached.`, 'error');
  return attachBytes(picked.filter((f) => f.bytes.length));
}

/* ---------- removing: the EmbeddedFiles name tree ---------- */

function embeddedTree(doc: PDFDocument): PDFDict | undefined {
  const names = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  return names?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
}

const textOf = (o: unknown): string | null => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : null);

/** Visits every [key, value] pair of a name tree; `visit` may delete the pair by returning true. */
function walkTree(node: PDFDict, visit: (key: string, value: unknown, leaf: PDFArray, index: number) => boolean | void) {
  const leaf = node.lookupMaybe(PDFName.of('Names'), PDFArray);
  if (leaf) {
    for (let i = 0; i + 1 < leaf.size(); i += 2) {
      const key = textOf(leaf.lookup(i));
      if (key === null) continue;
      if (visit(key, leaf.get(i + 1), leaf, i)) i -= 2;
    }
  }
  const kids = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
  if (kids) for (let i = 0; i < kids.size(); i++) walkTree(kids.lookup(i, PDFDict), visit);
}

function embeddedNames(doc: PDFDocument): string[] {
  const tree = embeddedTree(doc);
  const out: string[] = [];
  if (tree) walkTree(tree, (key) => void out.push(key));
  return out;
}

/** Takes one file out of the document, including its bytes (they must not linger in the saved file). */
function removeEmbedded(doc: PDFDocument, key: string): boolean {
  const tree = embeddedTree(doc);
  if (!tree) return false;
  let removed = false;
  const refs: PDFRef[] = [];
  walkTree(tree, (k, value, leaf, i) => {
    if (removed || k !== key) return false;
    removed = true;
    if (value instanceof PDFRef) {
      refs.push(value);
      const spec = doc.context.lookupMaybe(value, PDFDict);
      const ef = spec?.lookupMaybe(PDFName.of('EF'), PDFDict);
      if (ef) for (const [, v] of ef.entries()) if (v instanceof PDFRef) refs.push(v);
    }
    leaf.remove(i + 1);
    leaf.remove(i);
    return true;
  });
  if (!removed) return false;
  // PDF/A-3 files also list their embedded files under /AF
  const af = doc.catalog.lookupMaybe(PDFName.of('AF'), PDFArray);
  for (const ref of refs) {
    if (af) for (let i = af.size() - 1; i >= 0; i--) if (af.get(i) === ref) af.remove(i);
    doc.context.delete(ref);
  }
  if (!embeddedNames(doc).length) {
    const names = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
    names?.delete(PDFName.of('EmbeddedFiles'));
    if (names && !names.keys().length) doc.catalog.delete(PDFName.of('Names'));
  }
  return true;
}

export async function removeAttachment(a: Attached): Promise<boolean> {
  const ok = await transformDocument('Removing attachment', (doc) => {
    // stops before anything is swapped in, so no empty undo step is made
    if (!removeEmbedded(doc, a.key)) throw new Error(`${a.name} belongs to a note on a page, so delete that note instead.`);
  });
  if (ok) {
    await reload();
    notify(`Removed ${a.name}`);
  }
  return ok;
}
