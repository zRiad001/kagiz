// Split document: cut the open document into several PDF files.
import { useMemo, useState } from 'react';
import { PDFDocument } from '@cantoo/pdf-lib';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Dialog,
  Field,
  NumberInput,
  PDF_KIND,
  Select,
  TextInput,
  currentPdfBytes,
  docBaseName,
  notify,
  openCurrentPdf,
  openDialog,
  parsePageRange,
  saveFile,
  saveFiles,
  state,
  withBusy,
} from '../app';
import { pagesWord, rangeLabel, safeFileName, toRangeText } from './ranges';
import './split.css';

/* ---------- planning (pure) ---------- */

export type SplitMode = 'every' | 'ranges' | 'bookmarks' | 'single';

export interface Bookmark {
  title: string;
  /** zero-based page */
  page: number;
}

export interface Part {
  /** zero-based pages of the source, in output order */
  pages: number[];
  title?: string;
}

const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/**
 * Works out which pages go into which file. Returns null when the input is not usable
 * (a bad range), an empty list when there is nothing to split.
 */
export function planParts(
  mode: SplitMode,
  count: number,
  o: { every: number; ranges: string; marks: Bookmark[] },
): Part[] | null {
  if (mode === 'single') return run(0, count - 1).map((p) => ({ pages: [p] }));
  if (mode === 'every') {
    const n = Math.max(1, Math.floor(o.every));
    const parts: Part[] = [];
    for (let from = 0; from < count; from += n) parts.push({ pages: run(from, Math.min(count, from + n) - 1) });
    return parts;
  }
  if (mode === 'ranges') {
    const parts: Part[] = [];
    // "1-3, 4-6, 8" is three files; "1+3+5" puts separate pages into one file
    for (const text of o.ranges.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean)) {
      const pages: number[] = [];
      for (const piece of text.split('+')) {
        const r = parsePageRange(piece.trim(), count);
        if (!r || !piece.trim()) return null;
        pages.push(...r);
      }
      parts.push({ pages });
    }
    return parts;
  }
  // bookmarks: each top-level bookmark starts a file that runs up to the next one
  const marks = [...o.marks].sort((a, b) => a.page - b.page).filter((m, i, all) => i === 0 || m.page !== all[i - 1].page);
  return marks.map((m, i) => ({
    // pages in front of the first bookmark travel with it
    pages: run(i === 0 ? 0 : m.page, (marks[i + 1]?.page ?? count) - 1),
    title: m.title,
  }));
}

/** File names for the parts. Tokens: {name} {n} {range} {title}. Names are made unique. */
export function nameParts(parts: Part[], pattern: string, base: string): string[] {
  const digits = String(parts.length).length;
  const used = new Map<string, number>();
  return parts.map((p, i) => {
    const raw = (pattern.trim() || '{name}-{n}')
      .replace(/\{name\}/g, base)
      .replace(/\{n\}/g, String(i + 1).padStart(digits, '0'))
      .replace(/\{range\}/g, rangeLabel(p.pages))
      .replace(/\{title\}/g, p.title ?? '');
    const stem = safeFileName(raw.replace(/\.pdf$/i, ''));
    const seen = used.get(stem.toLowerCase()) ?? 0;
    used.set(stem.toLowerCase(), seen + 1);
    return `${seen ? `${stem}-${seen + 1}` : stem}.pdf`;
  });
}

/** Cuts the PDF into the given parts. */
export async function splitBytes(
  bytes: Uint8Array,
  parts: Part[],
  names: string[],
  progress?: (text: string) => void,
): Promise<{ name: string; bytes: Uint8Array }[]> {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out: { name: string; bytes: Uint8Array }[] = [];
  for (let i = 0; i < parts.length; i++) {
    progress?.(`Writing file ${i + 1} of ${parts.length}`);
    const doc = await PDFDocument.create();
    for (const page of await doc.copyPages(src, parts[i].pages)) doc.addPage(page);
    out.push({ name: names[i], bytes: await doc.save() });
    // let the busy indicator repaint on long jobs
    if (i % 5 === 4) await new Promise((r) => setTimeout(r));
  }
  return out;
}

/** Top-level bookmarks of a document, with the page each one points to. */
export async function readBookmarks(pdf: PDFDocumentProxy): Promise<Bookmark[]> {
  const outline = await pdf.getOutline();
  const marks: Bookmark[] = [];
  for (const item of outline ?? []) {
    try {
      let dest = item.dest as unknown;
      if (typeof dest === 'string') dest = await pdf.getDestination(dest);
      if (!Array.isArray(dest)) continue;
      const target = dest[0];
      const page = typeof target === 'number' ? target : target ? await pdf.getPageIndex(target) : -1;
      if (page >= 0) marks.push({ title: item.title.trim() || `Section ${marks.length + 1}`, page });
    } catch {
      /* a broken bookmark is skipped */
    }
  }
  return marks;
}

/* ---------- dialog ---------- */

interface Choice {
  mode: SplitMode;
  every: number;
  ranges: string;
  pattern: string;
}

let last: Partial<Choice> = {};

const DEFAULT_PATTERN: Record<SplitMode, string> = {
  every: '{name}-{range}',
  ranges: '{name}-{range}',
  single: '{name}-{range}',
  bookmarks: '{name}-{n}-{title}',
};

function SplitDialog({ count, marks, close }: { count: number; marks: Bookmark[]; close: (r?: { parts: Part[]; names: string[] }) => void }) {
  const base = docBaseName();
  const [c, setC] = useState<Choice>({
    mode: 'every',
    every: Math.min(10, Math.max(1, Math.ceil(count / 2))),
    ranges: '',
    pattern: '',
    ...last,
  });
  const [touched, setTouched] = useState(!!last.pattern);
  const set = (p: Partial<Choice>) => setC((x) => ({ ...x, ...p }));
  const pattern = touched ? c.pattern : DEFAULT_PATTERN[c.mode];

  const parts = useMemo(() => planParts(c.mode, count, { every: c.every, ranges: c.ranges, marks }), [c.mode, c.every, c.ranges, count, marks]);
  const names = useMemo(() => (parts ? nameParts(parts, pattern, base) : []), [parts, pattern, base]);
  const rangesBad = c.mode === 'ranges' && c.ranges.trim() !== '' && parts === null;
  const problem =
    c.mode === 'bookmarks' && !marks.length
      ? 'This document has no bookmarks to split at.'
      : rangesBad
        ? `A range is not valid. Pages go from 1 to ${count}, for example 1-3, 4-6, 9.`
        : parts && parts.length > 500
          ? 'That would make more than 500 files. Choose a larger step.'
          : '';
  const ok = !problem && !!parts && parts.length > 0;

  const hint: Record<SplitMode, string> = {
    every: `${pagesWord(count)} in the document.`,
    ranges: 'Each range becomes its own file. Separate ranges with commas; join pages of one file with +, as in 1+3.',
    bookmarks: marks.length ? `${marks.length} top-level ${marks.length === 1 ? 'bookmark' : 'bookmarks'}. Pages before the first one go into the first file.` : '',
    single: `${pagesWord(count)} make ${count} ${count === 1 ? 'file' : 'files'}.`,
  };

  return (
    <Dialog
      title="Split document"
      submitLabel="Split document"
      submitDisabled={!ok}
      width={520}
      onClose={() => close()}
      onSubmit={() => {
        last = { ...c, pattern: touched ? c.pattern : '' };
        if (parts) close({ parts, names });
      }}
    >
      <Field label="Split">
        <Select
          value={c.mode}
          onChange={(mode) => set({ mode })}
          options={[
            { value: 'every', label: 'By number of pages' },
            { value: 'ranges', label: 'By page ranges' },
            { value: 'bookmarks', label: 'At top-level bookmarks' },
            { value: 'single', label: 'One file per page' },
          ]}
        />
      </Field>
      {c.mode === 'every' && (
        <Field label="Pages per file">
          <NumberInput value={c.every} onChange={(every) => set({ every: Math.max(1, Math.round(every)) })} min={1} max={count} step={1} unit="pages" />
        </Field>
      )}
      {c.mode === 'ranges' && (
        <Field label="Ranges">
          <TextInput value={c.ranges} onChange={(ranges) => set({ ranges })} placeholder="e.g. 1-3, 4-6, 8-" invalid={rangesBad} autoFocus />
        </Field>
      )}
      {hint[c.mode] && !problem && <p className="sp-note">{hint[c.mode]}</p>}
      {problem && <p className="sp-note is-error">{problem}</p>}

      <div className="group">
        <span className="group-title">File names</span>
        <Field label="Name pattern" hint="{name} the document name, {n} the number, {range} the pages, {title} the bookmark.">
          <TextInput
            value={pattern}
            onChange={(v) => {
              setTouched(true);
              set({ pattern: v });
            }}
          />
        </Field>
        <div className="sp-preview" aria-live="polite">
          {ok && parts ? (
            <>
              <span className="sp-count">
                {parts.length === 1 ? 'One file' : `${parts.length} files`} will be made
              </span>
              <ul>
                {names.slice(0, 6).map((n, i) => (
                  <li key={i}>
                    <span className="sp-file" title={n}>
                      {n}
                    </span>
                    <span className="sp-pages">{pagesWord(parts[i].pages.length)}, {toRangeText(parts[i].pages)}</span>
                  </li>
                ))}
              </ul>
              {parts.length > 6 && <span className="sp-more">and {parts.length - 6} more</span>}
            </>
          ) : (
            <span className="sp-more">The file names will appear here.</span>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export async function splitDocument() {
  const count = state().pages.length;
  if (!count) return;
  // bookmarks come from the document as it would be saved
  const marks = await (async () => {
    try {
      const cur = await openCurrentPdf();
      try {
        return await readBookmarks(cur.pdf);
      } finally {
        cur.close();
      }
    } catch {
      return [] as Bookmark[];
    }
  })();
  const r = await openDialog<{ parts: Part[]; names: string[] }>((close) => <SplitDialog count={count} marks={marks} close={close} />);
  if (!r) return;
  const files = await withBusy('Splitting document', async (progress) => splitBytes(await currentPdfBytes(), r.parts, r.names, progress));
  if (!files) return;
  const saved =
    files.length === 1
      ? await saveFile({ suggestedName: files[0].name, bytes: files[0].bytes, kind: PDF_KIND })
      : await saveFiles(files, `${docBaseName()}-split`);
  if (saved) notify(files.length === 1 ? 'File saved' : `Split into ${files.length} files`);
}
