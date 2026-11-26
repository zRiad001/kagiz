import { useState } from 'react';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from '@cantoo/pdf-lib';
import { Dialog, Field, TextInput, describeSize, docBaseName, getSource, notify, openDialog, state, transformDocument, withBusy, currentPdfBytes } from '../app';
import { inheritedPassword, useProtect } from '../protect/store';
import { formatBytes } from '../watermark/lib';

/* ---------- helpers on the raw PDF structure ---------- */

const N = (s: string) => PDFName.of(s);
// getInfoDict is private in the typings, but it is the only way to reach the metadata dictionary
const infoOf = (doc: PDFDocument): PDFDict => (doc as unknown as { getInfoDict(): PDFDict }).getInfoDict();

function text(v: unknown): string {
  if (v instanceof PDFString || v instanceof PDFHexString) return v.decodeText();
  return '';
}

function pdfDate(v: string): string {
  // D:20260131120000+01'00'
  const m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(v);
  if (!m) return v;
  const d = new Date(+m[1], +(m[2] ?? 1) - 1, +(m[3] ?? 1), +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

interface Facts {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  rows: [string, string][];
}

async function gather(): Promise<Facts> {
  const s = state();
  const bytes = await currentPdfBytes();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const info = infoOf(doc);
  const get = (k: string) => text(info.lookup(N(k)));

  // fonts, read from the resources of the first pages
  const fonts = new Map<string, boolean>();
  doc.getPages()
    .slice(0, 40)
    .forEach((page) => {
      const fontDict = page.node.Resources()?.lookupMaybe(N('Font'), PDFDict);
      if (!fontDict) return;
      for (const [, ref] of fontDict.entries()) {
        const f = doc.context.lookup(ref);
        if (!(f instanceof PDFDict)) continue;
        const base = f.lookup(N('BaseFont'));
        if (!(base instanceof PDFName)) continue;
        const name = base.decodeText().replace(/^[A-Z]{6}\+/, '');
        let desc = f.lookup(N('FontDescriptor'));
        if (!(desc instanceof PDFDict)) {
          const kid = f.lookup(N('DescendantFonts'));
          const first = kid instanceof PDFArray ? doc.context.lookup(kid.get(0)) : undefined;
          desc = first instanceof PDFDict ? first.lookup(N('FontDescriptor')) : undefined;
        }
        const embedded = desc instanceof PDFDict && (desc.has(N('FontFile')) || desc.has(N('FontFile2')) || desc.has(N('FontFile3')));
        fonts.set(name, (fonts.get(name) ?? false) || embedded);
      }
    });

  const first = s.pages[s.current] ?? s.pages[0];
  const size = describeSize(first);
  const srcBytes = getSource(first.srcId).bytes;
  const version = /%PDF-(\d\.\d)/.exec(new TextDecoder('latin1').decode(srcBytes.slice(0, 20)))?.[1] ?? 'unknown';
  const protectedNow = useProtect.getState().settings
    ? 'Will be protected with the new password when you save'
    : inheritedPassword() !== null
      ? 'Yes, opened with a password (kept when you save)'
      : 'No';

  const rows: [string, string][] = [
    ['File name', s.docName ?? 'Untitled.pdf'],
    ['Pages', String(s.pages.length)],
    [`Size of page ${s.current + 1}`, size.format ? `${size.mm} (${size.format})` : size.mm],
    ['File size', `${formatBytes(bytes.length)} as it would be saved`],
    ['PDF version', version],
    ['Created with', get('Creator') || 'Not stated'],
    ['Producer', get('Producer') || 'Not stated'],
    ['Created', get('CreationDate') ? pdfDate(get('CreationDate')) : 'Not stated'],
    ['Modified', get('ModDate') ? pdfDate(get('ModDate')) : 'Not stated'],
    ['Fonts', fonts.size ? [...fonts].map(([n, e]) => `${n}${e ? '' : ' (not embedded)'}`).join(', ') : 'None found'],
    ['Protected', protectedNow],
  ];
  return { title: get('Title'), author: get('Author'), subject: get('Subject'), keywords: get('Keywords'), rows };
}

/* ---------- document properties ---------- */

type Editable = Pick<Facts, 'title' | 'author' | 'subject' | 'keywords'>;

function PropertiesDialog({ facts, close }: { facts: Facts; close: (v?: Editable) => void }) {
  const [v, setV] = useState<Editable>({ title: facts.title, author: facts.author, subject: facts.subject, keywords: facts.keywords });
  const set = (k: keyof Editable) => (x: string) => setV((p) => ({ ...p, [k]: x }));
  return (
    <Dialog title="Document properties" width={520} onClose={() => close()} onSubmit={() => close(v)} submitLabel="Save properties">
      <Field label="Title">
        <TextInput value={v.title} onChange={set('title')} autoFocus />
      </Field>
      <Field label="Author">
        <TextInput value={v.author} onChange={set('author')} />
      </Field>
      <Field label="Subject">
        <TextInput value={v.subject} onChange={set('subject')} />
      </Field>
      <Field label="Keywords" hint="Separate with commas">
        <TextInput value={v.keywords} onChange={set('keywords')} />
      </Field>
      <div className="group">
        <span className="group-title">About this file</span>
        <dl className="dt-facts">
          {facts.rows.map(([k, val]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt>{k}</dt>
              <dd>{val}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Dialog>
  );
}

/* ---------- hidden information ---------- */

interface Found {
  label: string;
  clear: (doc: PDFDocument) => void;
}

const isJs = (a: unknown) => a instanceof PDFDict && a.lookup(N('S')) instanceof PDFName && (a.lookup(N('S')) as PDFName).decodeText() === 'JavaScript';

/** What hidden information this document holds, each with the code that removes it. */
function inspect(doc: PDFDocument): Found[] {
  const ctx = doc.context;
  const cat = doc.catalog;
  const info = infoOf(doc);
  const names = cat.lookupMaybe(N('Names'), PDFDict);
  const found: Found[] = [];

  if (info.keys().length)
    found.push({
      label: `Document information (title, author, dates and other fields: ${info.keys().length} in all)`,
      clear: () => info.keys().forEach((k) => info.delete(k)),
    });
  if (cat.has(N('Metadata'))) found.push({ label: 'Embedded metadata (XMP)', clear: () => cat.delete(N('Metadata')) });

  const annots = () =>
    doc.getPages().flatMap((p) => {
      const a = p.node.Annots();
      return a ? a.asArray().map((r) => ({ page: p, ref: r, dict: ctx.lookup(r) })) : [];
    });
  const jsPlaces: (() => void)[] = [];
  if (names?.has(N('JavaScript'))) jsPlaces.push(() => names.delete(N('JavaScript')));
  if (isJs(ctx.lookup(cat.get(N('OpenAction'))))) jsPlaces.push(() => cat.delete(N('OpenAction')));
  if (cat.has(N('AA'))) jsPlaces.push(() => cat.delete(N('AA')));
  for (const p of doc.getPages()) if (p.node.has(N('AA'))) jsPlaces.push(() => p.node.delete(N('AA')));
  for (const { dict } of annots()) {
    if (!(dict instanceof PDFDict)) continue;
    if (dict.has(N('AA'))) jsPlaces.push(() => dict.delete(N('AA')));
    if (isJs(ctx.lookup(dict.get(N('A'))))) jsPlaces.push(() => dict.delete(N('A')));
  }
  if (jsPlaces.length) found.push({ label: 'Scripts (JavaScript)', clear: () => jsPlaces.forEach((f) => f()) });

  const thumbs = doc.getPages().filter((p) => p.node.has(N('Thumb')));
  if (thumbs.length) found.push({ label: `Page thumbnails (${thumbs.length})`, clear: () => thumbs.forEach((p) => p.node.delete(N('Thumb'))) });

  const files = annots().filter((a) => a.dict instanceof PDFDict && a.dict.lookup(N('Subtype')) === N('FileAttachment'));
  if (names?.has(N('EmbeddedFiles')) || cat.has(N('AF')) || files.length)
    found.push({
      label: 'Attached files',
      clear: () => {
        names?.delete(N('EmbeddedFiles'));
        cat.delete(N('AF'));
        for (const { page, ref } of files) {
          const arr = page.node.Annots();
          const i = arr ? arr.asArray().indexOf(ref) : -1;
          if (arr && i >= 0) arr.remove(i);
        }
      },
    });

  const piece = doc.getPages().filter((p) => p.node.has(N('PieceInfo')) || p.node.has(N('Metadata')));
  if (cat.has(N('PieceInfo')) || piece.length)
    found.push({
      label: 'Private data left by other programs',
      clear: () => {
        cat.delete(N('PieceInfo'));
        piece.forEach((p) => {
          p.node.delete(N('PieceInfo'));
          p.node.delete(N('Metadata'));
        });
      },
    });
  return found;
}

function RemoveDialog({ found, close }: { found: Found[]; close: (ok?: boolean) => void }) {
  return (
    <Dialog title="Remove hidden information" width={440} onClose={() => close(false)} onSubmit={() => close(true)} submitLabel="Remove hidden information" danger>
      <p className="dialog-text">This document contains the following. It will be removed. The visible pages stay as they are, and you can undo it with Ctrl+Z.</p>
      <ul className="dt-list">
        {found.map((f) => (
          <li key={f.label}>{f.label}</li>
        ))}
      </ul>
    </Dialog>
  );
}

export async function showProperties() {
  const facts = await withBusy('Reading document', gather);
  if (!facts) return;
  const v = await openDialog<Editable>((close) => <PropertiesDialog facts={facts} close={close} />);
  if (!v) return;
  const changed = (['title', 'author', 'subject', 'keywords'] as const).filter((k) => v[k] !== facts[k]);
  if (!changed.length) return;
  const keys = { title: 'Title', author: 'Author', subject: 'Subject', keywords: 'Keywords' } as const;
  const ok = await transformDocument('Updating properties', (doc) => {
    const info = infoOf(doc);
    for (const k of changed) {
      const value = v[k].trim();
      if (value) info.set(N(keys[k]), PDFHexString.fromText(value));
      else info.delete(N(keys[k]));
    }
    doc.setModificationDate(new Date());
  });
  if (ok) notify('Properties saved');
}

export async function removeHidden() {
  const found = await withBusy('Looking for hidden information', async () => {
    const doc = await PDFDocument.load(await currentPdfBytes(), { ignoreEncryption: true, updateMetadata: false });
    return inspect(doc).map((f) => f.label);
  });
  if (!found) return;
  if (!found.length) return notify('No hidden information found');
  const ok = await openDialog<boolean>((close) => <RemoveDialog found={found.map((label) => ({ label, clear: () => {} }))} close={close} />);
  if (!ok) return;
  const done = await transformDocument('Removing hidden information', (doc) => {
    for (const f of inspect(doc)) f.clear(doc);
  });
  if (done) notify(`Hidden information removed (${found.length} ${found.length === 1 ? 'kind' : 'kinds'})`);
}
