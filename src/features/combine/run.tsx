// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
// Combine files: merge PDFs and pictures into one document, in the order of a list the user arranges.
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { FileImage, FileStack, FileText, GripVertical, Plus, Trash2 } from 'lucide-react';
import { PDFDocument } from '@cantoo/pdf-lib';
import type { Feature } from '../api';
import {
  Button,
  Dialog,
  Field,
  IconButton,
  Segmented,
  TextInput,
  describeSize,
  notify,
  openDialog,
  parsePageRange,
  pickFiles,
  renderProxy,
  state,
  withBusy,
  type PageRef,
} from '../app';
import { openPdf } from '../../engine/pdfjs';
import { IMAGE_OR_PDF_KIND, addImagePages, prepareImage, type ImageFit, type PreparedImage } from '../page-insert/build';
import { WhereField, defaultWhere, positionFor, type Where } from '../page-insert/where';
import './combine.css';

/* ---------- the operation (no dialog, no store) ---------- */

export interface CombineInput {
  name: string;
  /** a PDF, or a picture that prepareImage already accepted */
  source: { kind: 'pdf'; bytes: Uint8Array; pages: number[] } | { kind: 'image'; image: PreparedImage };
}

/** Merges the inputs, in order, into one PDF. Pictures become pages according to `fit`. */
export async function combineFiles(
  inputs: CombineInput[],
  fit: ImageFit = 'a4',
  progress?: (text: string) => void,
): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (let i = 0; i < inputs.length; i++) {
    const { name, source } = inputs[i];
    progress?.(`Adding ${name} (${i + 1} of ${inputs.length})`);
    if (source.kind === 'image') {
      await addImagePages(out, [source.image], fit);
      continue;
    }
    const src = await PDFDocument.load(source.bytes, { ignoreEncryption: true });
    for (const page of await out.copyPages(src, source.pages)) out.addPage(page);
  }
  return out.save();
}

/* ---------- reading the files the user adds ---------- */

interface Entry {
  id: number;
  name: string;
  kind: 'pdf' | 'image';
  bytes: Uint8Array;
  image?: PreparedImage;
  pages: number;
  size: string;
  range: string;
  thumb?: string;
  error?: string;
}

let seq = 0;
const isPdf = (b: Uint8Array) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

async function readEntry(f: { name: string; bytes: Uint8Array }): Promise<Entry> {
  const base = { id: ++seq, name: f.name, bytes: f.bytes, range: '' };
  try {
    if (isPdf(f.bytes) || /\.pdf$/i.test(f.name)) {
      const doc = await PDFDocument.load(f.bytes); // throws for password-protected files
      const first = doc.getPage(0);
      const { width, height } = first.getSize();
      const turned = first.getRotation().angle % 180 !== 0;
      const ref = { w: turned ? height : width, h: turned ? width : height, rot: 0 } as PageRef;
      const d = describeSize(ref);
      return { ...base, kind: 'pdf', pages: doc.getPageCount(), size: d.format ?? d.mm };
    }
    const image = await prepareImage(f.name, f.bytes);
    return { ...base, kind: 'image', image, pages: 1, size: `${image.w} × ${image.h} px` };
  } catch (e) {
    const protectedFile = /encrypt/i.test(String((e as Error)?.message ?? e));
    return {
      ...base,
      kind: 'pdf',
      pages: 0,
      size: '',
      error: protectedFile
        ? 'Password protected. Open it on its own, then use Save as to remove the password.'
        : 'Kagiz cannot read this file.',
    };
  }
}

/** Small picture of the first page, as a data URL. */
async function makeThumb(e: Entry): Promise<string | undefined> {
  try {
    if (e.image) {
      const blob = new Blob([e.image.bytes as BlobPart], { type: e.image.type === 'png' ? 'image/png' : 'image/jpeg' });
      const bmp = await createImageBitmap(blob);
      const k = 96 / Math.max(bmp.width, bmp.height);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * k));
      c.height = Math.max(1, Math.round(bmp.height * k));
      c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close();
      return c.toDataURL('image/jpeg', 0.7);
    }
    const pdf = await openPdf(e.bytes);
    try {
      const page = await pdf.getPage(1);
      const vp = page.getViewport({ scale: 1 });
      const canvas = await renderProxy(page, 96 / Math.max(vp.width, vp.height));
      return canvas.toDataURL('image/jpeg', 0.7);
    } finally {
      void pdf.loadingTask.destroy();
    }
  } catch {
    return undefined;
  }
}

/* ---------- dialog ---------- */

type Target = 'new' | 'into';

interface Choice {
  target: Target;
  where: Where;
}

let last: Partial<Choice> = {};

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function CombineDialog({ initial, close }: { initial: Entry[]; close: (r?: { entries: Entry[]; choice: Choice }) => void }) {
  const hasDoc = state().pages.length > 0;
  const [entries, setEntries] = useState<Entry[]>(initial);
  const [choice, setChoice] = useState<Choice>({ target: hasDoc ? 'into' : 'new', where: defaultWhere(), ...last });
  const [over, setOver] = useState<number | null>(null);
  const [fileDrag, setFileDrag] = useState(false);
  const dragId = useRef<number | null>(null);
  const body = useRef<HTMLDivElement>(null);

  const add = async (files: { name: string; bytes: Uint8Array }[]) => {
    const fresh: Entry[] = [];
    for (const f of files) fresh.push(await readEntry(f));
    setEntries((x) => [...x, ...fresh]);
    for (const e of fresh) {
      if (e.error) continue;
      void makeThumb(e).then((thumb) => thumb && setEntries((x) => x.map((y) => (y.id === e.id ? { ...y, thumb } : y))));
    }
  };

  // thumbnails for the files the dialog was opened with
  useEffect(() => {
    for (const e of initial) {
      if (e.error) continue;
      void makeThumb(e).then((thumb) => thumb && setEntries((x) => x.map((y) => (y.id === e.id ? { ...y, thumb } : y))));
    }
  }, [initial]);

  const choose = async () => void (await add(await pickFiles(IMAGE_OR_PDF_KIND, true)));

  const selection = (e: Entry) => (e.kind === 'pdf' && !e.error ? parsePageRange(e.range, e.pages) : []);
  const usable = entries.filter((e) => !e.error);
  const rangesOk = usable.every((e) => selection(e) !== null);
  const total = usable.reduce((n, e) => n + (e.kind === 'image' ? 1 : (selection(e)?.length ?? 0)), 0);
  const patch = (id: number, p: Partial<Entry>) => setEntries((x) => x.map((y) => (y.id === id ? { ...y, ...p } : y)));

  const move = (id: number, to: number) =>
    setEntries((x) => {
      const from = x.findIndex((y) => y.id === id);
      if (from < 0) return x;
      const next = x.filter((y) => y.id !== id);
      next.splice(Math.max(0, Math.min(next.length, to > from ? to - 1 : to)), 0, x[from]);
      return next;
    });

  const onFileDrop = async (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    setFileDrag(false);
    const files = await Promise.all(Array.from(e.dataTransfer.files).map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
    await add(files);
  };

  const summary = useMemo(
    () => (usable.length ? `${plural(usable.length, 'file')}, ${plural(total, 'page')} in the result` : ''),
    [usable.length, total],
  );

  return (
    <Dialog
      title="Combine files"
      submitLabel="Combine files"
      submitDisabled={!usable.length || !rangesOk || total === 0}
      width={600}
      onClose={() => close()}
      onSubmit={() => {
        last = choice;
        close({ entries: usable, choice });
      }}
      footerStart={
        entries.length ? (
          <Button icon={Plus} onClick={() => void choose()}>
            Add files
          </Button>
        ) : undefined
      }
    >
      <div
        ref={body}
        className={`cb-drop${fileDrag ? ' is-over' : ''}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setFileDrag(true);
          }
        }}
        onDragLeave={(e) => !body.current?.contains(e.relatedTarget as Node | null) && setFileDrag(false)}
        onDrop={(e) => void onFileDrop(e)}
      >
        {entries.length ? (
          <ul className="cb-list" aria-label="Files to combine">
            {entries.map((e, i) => {
              const invalid = !e.error && e.kind === 'pdf' && selection(e) === null;
              return (
                <li
                  key={e.id}
                  className={`cb-row${over === i ? ' drop-before' : ''}${over === entries.length && i === entries.length - 1 ? ' drop-after' : ''}${e.error ? ' has-error' : ''}`}
                  onDragOver={(ev) => {
                    if (dragId.current === null) return;
                    ev.preventDefault();
                    const r = ev.currentTarget.getBoundingClientRect();
                    setOver(ev.clientY < r.top + r.height / 2 ? i : i + 1);
                  }}
                  onDrop={(ev) => {
                    if (dragId.current === null || over === null) return;
                    ev.preventDefault();
                    move(dragId.current, over);
                    dragId.current = null;
                    setOver(null);
                  }}
                >
                  <button
                    type="button"
                    className="cb-grip"
                    draggable
                    aria-label={`Move ${e.name}. Drag, or press Alt with the arrow keys.`}
                    title="Drag to reorder"
                    data-grip={e.id}
                    onDragStart={(ev) => {
                      dragId.current = e.id;
                      ev.dataTransfer.effectAllowed = 'move';
                      ev.dataTransfer.setData('text/plain', 'kagiz-file');
                      const row = (ev.currentTarget as HTMLElement).closest('li');
                      if (row) ev.dataTransfer.setDragImage(row, 12, 12);
                    }}
                    onDragEnd={() => {
                      dragId.current = null;
                      setOver(null);
                    }}
                    onKeyDown={(ev) => {
                      if (!ev.altKey || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
                      ev.preventDefault();
                      move(e.id, ev.key === 'ArrowUp' ? i - 1 : i + 2);
                      requestAnimationFrame(() => body.current?.querySelector<HTMLElement>(`[data-grip="${e.id}"]`)?.focus());
                    }}
                  >
                    <GripVertical size={16} aria-hidden />
                  </button>
                  <span className="cb-thumb" aria-hidden>
                    {e.thumb ? <img src={e.thumb} alt="" /> : e.kind === 'image' ? <FileImage size={18} /> : <FileText size={18} />}
                  </span>
                  <span className="cb-info">
                    <span className="cb-name" title={e.name}>
                      {e.name}
                    </span>
                    <span className={`cb-meta${e.error ? ' is-error' : ''}`}>
                      {e.error ?? (e.kind === 'image' ? `Picture, ${e.size}` : `${plural(e.pages, 'page')}, ${e.size}`)}
                    </span>
                  </span>
                  {e.kind === 'pdf' && !e.error && e.pages > 1 ? (
                    <span className="cb-range">
                      <TextInput
                        value={e.range}
                        onChange={(range) => patch(e.id, { range })}
                        placeholder="e.g. 1-3, 5, 8-"
                        invalid={invalid}
                      />
                    </span>
                  ) : (
                    <span />
                  )}
                  <IconButton icon={Trash2} label={`Remove ${e.name}`} small onClick={() => setEntries((x) => x.filter((y) => y.id !== e.id))} />
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="cb-empty">
            <FileStack size={28} aria-hidden />
            <strong>Add the PDFs and pictures you want in one file</strong>
            <span>Drop them here, or use the button. You can reorder them afterwards.</span>
            <Button variant="primary" icon={Plus} onClick={() => void choose()}>
              Add files
            </Button>
          </div>
        )}
      </div>

      {entries.some((e) => e.kind === 'pdf' && !e.error && e.pages > 1) && (
        <p className="cb-hint">In the page box of a file, type the pages to take, for example 1-3, 5, 8-. Empty means all pages.</p>
      )}

      <div className="group">
        <span className="group-title">Result</span>
        {hasDoc && (
          <Field label="Create">
            <Segmented
              label="Where the result goes"
              value={choice.target}
              onChange={(target) => setChoice((c) => ({ ...c, target }))}
              options={[
                { value: 'into', label: 'In the open document' },
                { value: 'new', label: 'In a new document' },
              ]}
            />
          </Field>
        )}
        {hasDoc && choice.target === 'into' && <WhereField value={choice.where} onChange={(where) => setChoice((c) => ({ ...c, where }))} />}
        {summary && <p className="cb-sum">{summary}</p>}
      </div>
    </Dialog>
  );
}

/* ---------- command ---------- */

export async function runCombine(initialFiles: { name: string; bytes: Uint8Array }[] = []) {
  const initial: Entry[] = [];
  for (const f of initialFiles) initial.push(await readEntry(f));
  const r = await openDialog<{ entries: Entry[]; choice: Choice }>((close) => <CombineDialog initial={initial} close={close} />);
  if (!r) return;
  const inputs: CombineInput[] = r.entries.map((e) => ({
    name: e.name,
    source: e.image
      ? { kind: 'image', image: e.image }
      : { kind: 'pdf', bytes: e.bytes, pages: parsePageRange(e.range, e.pages) ?? [] },
  }));
  const done = await withBusy('Combining files', async (progress) => {
    const bytes = await combineFiles(inputs, 'a4', progress);
    const s = state();
    if (r.choice.target === 'into' && s.pages.length) await s.insertDocument('Combined.pdf', bytes, positionFor(r.choice.where));
    else await s.openDocs([{ name: 'Combined.pdf', bytes }], 'replace');
    if (r.choice.target !== 'into' || !s.pages.length) state().markDirty();
    return true;
  });
  if (done) notify(inputs.length === 1 ? 'File added' : `${inputs.length} files combined`);
}

function StartLink() {
  return (
    <div className="cb-start">
      <Button variant="quiet" icon={FileStack} onClick={() => void runCombine()}>
        Combine several files into one PDF
      </Button>
    </div>
  );
}

const feature: Feature = {
  id: 'combine',
  emptyState: StartLink,
  commands: [
    {
      id: 'combine.files',
      title: 'Combine files',
      description: 'Merge PDFs and pictures into one document',
      group: 'pages',
      icon: FileStack,
      needsDoc: false,
      keywords: 'merge join append pdf concatenate images',
      run: () => runCombine(),
    },
  ],
};

export default feature;
