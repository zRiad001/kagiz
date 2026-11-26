// Set page labels: sets the PDF page labels ("i, ii, iii", "A-1", ...) a reader shows instead of plain 1, 2, 3.
import { useState } from 'react';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from '@cantoo/pdf-lib';
import { Button, Dialog, Field, NumberInput, Select, TextInput, notify, openDialog, parsePageRange, state, transformDocument } from '../app';
import { pagesWord } from '../split/ranges';
import { selectedRangeText } from '../watermark/lib';
import './page-labels.css';

export type LabelStyle = 'D' | 'r' | 'R' | 'A' | 'a' | '';

export interface LabelEntry {
  /** first page (zero-based) this entry applies to */
  page: number;
  style: LabelStyle;
  prefix: string;
  start: number;
}

const name = PDFName.of;

/* ---------- reading and writing the number tree ---------- */

/** Every label entry of the document, in page order. */
export function readLabelEntries(doc: PDFDocument): LabelEntry[] {
  const root = doc.catalog.lookupMaybe(name('PageLabels'), PDFDict);
  if (!root) return [];
  const out: LabelEntry[] = [];
  const walk = (node: PDFDict, depth: number) => {
    if (depth > 8) return;
    const nums = node.lookupMaybe(name('Nums'), PDFArray);
    if (nums) {
      for (let i = 0; i + 1 < nums.size(); i += 2) {
        const key = nums.lookup(i);
        const dict = nums.lookup(i + 1);
        if (!(key instanceof PDFNumber) || !(dict instanceof PDFDict)) continue;
        const s = dict.lookupMaybe(name('S'), PDFName)?.decodeText() ?? '';
        const p = dict.lookup(name('P'));
        out.push({
          page: key.asNumber(),
          style: (['D', 'r', 'R', 'A', 'a'].includes(s) ? s : '') as LabelStyle,
          prefix: p instanceof PDFString || p instanceof PDFHexString ? p.decodeText() : '',
          start: dict.lookupMaybe(name('St'), PDFNumber)?.asNumber() ?? 1,
        });
      }
    }
    const kids = node.lookupMaybe(name('Kids'), PDFArray);
    for (let i = 0; kids && i < kids.size(); i++) {
      const kid = kids.lookup(i);
      if (kid instanceof PDFDict) walk(kid, depth + 1);
    }
  };
  walk(root, 0);
  return out.sort((a, b) => a.page - b.page);
}

function writeLabelEntries(doc: PDFDocument, entries: LabelEntry[]) {
  if (!entries.length) {
    doc.catalog.delete(name('PageLabels'));
    return;
  }
  const nums: unknown[] = [];
  for (const e of entries) {
    const dict: Record<string, unknown> = {};
    if (e.style) dict.S = name(e.style);
    if (e.prefix) dict.P = PDFHexString.fromText(e.prefix);
    if (e.start !== 1) dict.St = PDFNumber.of(e.start);
    nums.push(PDFNumber.of(e.page), doc.context.obj(dict as never));
  }
  doc.catalog.set(name('PageLabels'), doc.context.obj({ Nums: nums } as never));
}

/**
 * Gives pages from..to (zero-based, inclusive) their own numbering. Labels the document
 * already had before `from` and after `to` keep reading the way they did.
 */
export function applyLabels(doc: PDFDocument, from: number, to: number, style: LabelStyle, prefix: string, start: number) {
  const count = doc.getPageCount();
  const old = readLabelEntries(doc);
  const covering = (page: number) => [...old].reverse().find((e) => e.page <= page);
  const kept = old.filter((e) => e.page < from);
  const next: LabelEntry[] = [...kept];
  if (from > 0 && !kept.some((e) => e.page === 0)) next.unshift({ page: 0, style: 'D', prefix: '', start: 1 });
  next.push({ page: from, style, prefix, start });
  if (to + 1 < count) {
    const cover = covering(to + 1) ?? { page: 0, style: 'D' as LabelStyle, prefix: '', start: 1 };
    next.push({ ...cover, page: to + 1, start: cover.start + (to + 1 - cover.page) });
    next.push(...old.filter((e) => e.page > to + 1));
  }
  writeLabelEntries(doc, next);
}

export function removeLabels(doc: PDFDocument) {
  doc.catalog.delete(name('PageLabels'));
}

/* ---------- showing a label ---------- */

const ROMAN: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];

function roman(n: number): string {
  let out = '';
  for (const [v, s] of ROMAN) while (n >= v) (out += s), (n -= v);
  return out;
}

/** The label text of page number `n` of a numbering run (PDF style: 27 is AA, 53 is AAA). */
export function formatLabel(style: LabelStyle, prefix: string, n: number): string {
  let body = '';
  if (style === 'D') body = String(n);
  else if (style === 'r') body = roman(n);
  else if (style === 'R') body = roman(n).toUpperCase();
  else if (style === 'A' || style === 'a') {
    const letter = String.fromCharCode(65 + ((n - 1) % 26));
    body = letter.repeat(Math.floor((n - 1) / 26) + 1);
    if (style === 'a') body = body.toLowerCase();
  }
  return prefix + body;
}

/* ---------- dialog ---------- */

interface Choice {
  from: number;
  to: number;
  style: LabelStyle;
  prefix: string;
  start: number;
}

let last: Partial<Omit<Choice, 'from' | 'to'>> = {};

const STYLES: { value: LabelStyle | 'none'; label: string }[] = [
  { value: 'D', label: '1, 2, 3' },
  { value: 'r', label: 'i, ii, iii' },
  { value: 'R', label: 'I, II, III' },
  { value: 'A', label: 'A, B, C' },
  { value: 'a', label: 'a, b, c' },
  { value: 'none', label: 'Prefix only, no number' },
];

function LabelsDialog({ count, close }: { count: number; close: (r?: Choice | 'remove') => void }) {
  const [range, setRange] = useState(() => selectedRangeText());
  const [c, setC] = useState<Omit<Choice, 'from' | 'to'>>({ style: 'D', prefix: '', start: 1, ...last });
  const set = (p: Partial<Omit<Choice, 'from' | 'to'>>) => setC((x) => ({ ...x, ...p }));
  const pages = parsePageRange(range, count);
  // one numbering run covers one stretch of pages in a row
  const contiguous = !!pages?.length && pages.every((p, i) => i === 0 || p === pages[i - 1] + 1);
  const from = (pages?.[0] ?? 0) + 1;
  const to = (pages?.[pages.length - 1] ?? 0) + 1;
  const valid = contiguous && c.start >= 1 && Number.isInteger(c.start) && !(c.style === '' && !c.prefix);
  const total = contiguous ? pages!.length : 0;
  const sample = Array.from({ length: Math.min(total, 6) }, (_, i) => formatLabel(c.style, c.prefix, c.start + i) || '(empty)');
  const rangeHint = pages === null ? `Use page numbers from 1 to ${count}, for example 1-4` : !contiguous ? 'Use one stretch of pages in a row, for example 1-4. Do other stretches separately.' : range.trim() ? `${pagesWord(total)} of ${count}` : 'Empty means all pages';
  return (
    <Dialog
      title="Set page labels"
      submitLabel="Set page labels"
      submitDisabled={!valid}
      onClose={() => close()}
      onSubmit={() => {
        last = c;
        close({ ...c, from, to });
      }}
      footerStart={<Button onClick={() => close('remove')}>Remove all labels</Button>}
    >
      <Field label="Pages" hint={rangeHint}>
        <TextInput value={range} onChange={setRange} placeholder="e.g. 1-3, 5, 8-" invalid={!contiguous} autoFocus />
      </Field>
      <Field label="Style">
        <Select value={c.style === '' ? 'none' : c.style} onChange={(v) => set({ style: v === 'none' ? '' : (v as LabelStyle) })} options={STYLES} />
      </Field>
      <Field label="Prefix" hint="Optional text before each number, such as A- or Appendix">
        <TextInput value={c.prefix} onChange={(prefix) => set({ prefix })} placeholder="none" />
      </Field>
      {c.style !== '' && (
        <Field label="Start at">
          <NumberInput value={c.start} onChange={(start) => set({ start: Math.round(start) })} min={1} step={1} />
        </Field>
      )}
      <div className="pl-preview" aria-live="polite">
        {valid ? (
          <>
            {pagesWord(total)} from page {from} will read <strong>{sample.join(', ')}</strong>
            {total > sample.length ? ' …' : ''}
          </>
        ) : (
          <>{contiguous ? 'Type a prefix when there is no number.' : 'Choose the pages to label.'}</>
        )}
      </div>
    </Dialog>
  );
}

export async function setPageLabels() {
  const count = state().pages.length;
  if (!count) return;
  const r = await openDialog<Choice | 'remove'>((close) => <LabelsDialog count={count} close={close} />);
  if (!r) return;
  if (r === 'remove') {
    if (await transformDocument('Removing page labels', (doc) => removeLabels(doc))) notify('Page labels removed');
    return;
  }
  const ok = await transformDocument('Setting page labels', (doc) => applyLabels(doc, r.from - 1, r.to - 1, r.style, r.prefix, r.start));
  if (ok) notify(`Page labels set on pages ${r.from} to ${r.to}`);
}
