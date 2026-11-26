// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
import { useRef, useState } from 'react';
import { Hash, PanelBottom } from 'lucide-react';
import type { PDFDocument } from '@cantoo/pdf-lib';
import type { Feature } from '../api';
import { Button, Dialog, Field, NumberInput, Select, TextInput, MM, docBaseName, notify, openDialog, parsePageRange, state, transformDocument } from '../app';
import { Num, PagePreview, RangeField, Split, colorOf, embedNoto, overlay, selectedRangeText } from '../watermark/lib';
import './header-footer.css';

type SlotKey = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';
const SLOT_LABEL: Record<SlotKey, string> = { tl: 'Top left', tc: 'Top centre', tr: 'Top right', bl: 'Bottom left', bc: 'Bottom centre', br: 'Bottom right' };
const SLOT_ROW: Record<SlotKey, string> = { tl: 'Header left', tc: 'Header centre', tr: 'Header right', bl: 'Footer left', bc: 'Footer centre', br: 'Footer right' };
const SLOT_OPTIONS = (Object.keys(SLOT_LABEL) as SlotKey[]).map((value) => ({ value, label: SLOT_LABEL[value] }));

interface Layout {
  size: number;
  top: number;
  bottom: number;
  side: number;
}

/** One page to write on: its place in the document being edited and its position within the chosen range. */
interface Target {
  at: number;
  /** position within the chosen range (0 for the first page stamped) */
  seq: number;
  /** position in the whole document, which is what page numbers count */
  real: number;
}

const date = () => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());

/** Writes one line of text per slot on every target page. Used by the real action and by the preview. */
async function drawSlots(doc: PDFDocument, targets: Target[], layout: Layout, textFor: (slot: SlotKey, t: Target) => string) {
  const font = await embedNoto(doc);
  const color = colorOf('#191d1c');
  for (const t of targets) {
    overlay(doc.getPage(t.at), 'front', (vw, vh) => {
      const page = doc.getPage(t.at);
      for (const slot of Object.keys(SLOT_LABEL) as SlotKey[]) {
        const text = textFor(slot, t);
        if (!text) continue;
        const w = font.widthOfTextAtSize(text, layout.size);
        const x = slot[1] === 'l' ? layout.side * MM : slot[1] === 'r' ? vw - layout.side * MM - w : (vw - w) / 2;
        const y = slot[0] === 't' ? vh - layout.top * MM - layout.size * 0.78 : layout.bottom * MM;
        page.drawText(text, { x, y, size: layout.size, font, color });
      }
    });
  }
}

/* ---------- header and footer ---------- */

interface HF extends Layout {
  slots: Record<SlotKey, string>;
  start: number;
  range: string;
}

let lastHF: HF = { slots: { tl: '', tc: '', tr: '', bl: '', bc: 'Page {page} of {total}', br: '' }, size: 10, top: 12, bottom: 12, side: 15, start: 1, range: '' };

export async function applyHeaderFooter(doc: PDFDocument, o: HF, targets: Target[], total: number) {
  const file = docBaseName();
  const today = date();
  await drawSlots(doc, targets, o, (slot, t) =>
    o.slots[slot]
      .replaceAll('{page}', String(o.start + t.real))
      .replaceAll('{total}', String(total))
      .replaceAll('{date}', today)
      .replaceAll('{file}', file),
  );
}

const TOKENS = [
  { token: '{page}', label: 'Page number' },
  { token: '{total}', label: 'Total pages' },
  { token: '{date}', label: 'Date' },
  { token: '{file}', label: 'File name' },
];

function HeaderFooterDialog({ close }: { close: (o?: HF) => void }) {
  const count = state().pages.length;
  const [o, setO] = useState(() => ({ ...lastHF, range: selectedRangeText() }));
  const refs = useRef<Partial<Record<SlotKey, HTMLInputElement | null>>>({});
  const [focus, setFocus] = useState<SlotKey>('bc');
  const set = <K extends keyof HF>(k: K, v: HF[K]) => setO((p) => ({ ...p, [k]: v }));
  const targets = parsePageRange(o.range, count);
  const any = Object.values(o.slots).some((s) => s.trim());
  const ready = !!targets?.length && any && o.size > 0;

  const insert = (token: string) => {
    const el = refs.current[focus];
    const from = el?.selectionStart ?? o.slots[focus].length;
    const to = el?.selectionEnd ?? from;
    const text = o.slots[focus];
    set('slots', { ...o.slots, [focus]: text.slice(0, from) + token + text.slice(to) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(from + token.length, from + token.length);
    });
  };

  const row = (keys: SlotKey[]) =>
    keys.map((k) => (
      <Field key={k} label={SLOT_ROW[k]}>
        <input
          className="input"
          aria-label={SLOT_ROW[k]}
          ref={(el) => {
            refs.current[k] = el;
          }}
          value={o.slots[k]}
          onFocus={() => setFocus(k)}
          onChange={(e) => set('slots', { ...o.slots, [k]: e.target.value })}
          autoFocus={k === 'bc'}
        />
      </Field>
    ));

  return (
    <Dialog
      title="Add header and footer"
      width={760}
      onClose={() => close()}
      onSubmit={() => {
        lastHF = o;
        close(o);
      }}
      submitLabel="Add header and footer"
      submitDisabled={!ready}
    >
      <Split
        preview={
          <PagePreview
            index={targets?.[0] ?? 0}
            deps={[JSON.stringify(o)]}
            build={(doc, real) => (ready ? applyHeaderFooter(doc, o, [{ at: 0, seq: 0, real }], count) : undefined)}
          />
        }
      >
        {row(['tl', 'tc', 'tr'])}
        {row(['bl', 'bc', 'br'])}
        <Field label="Insert" hint="Goes into the box you clicked last">
          <span className="hf-tokens" role="group" aria-label="Insert into the selected box">
            {TOKENS.map((t) => (
              <Button key={t.token} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(t.token)}>
                {t.label}
              </Button>
            ))}
          </span>
        </Field>
        <Field label="Font size">
          <Num value={o.size} onChange={(v) => set('size', v)} min={4} max={72} unit="pt" label="Font size" />
        </Field>
        <Field label="Top margin">
          <Num value={o.top} onChange={(v) => set('top', v)} min={0} max={100} unit="mm" label="Top margin" />
        </Field>
        <Field label="Bottom margin">
          <Num value={o.bottom} onChange={(v) => set('bottom', v)} min={0} max={100} unit="mm" label="Bottom margin" />
        </Field>
        <Field label="Side margin">
          <Num value={o.side} onChange={(v) => set('side', v)} min={0} max={100} unit="mm" label="Side margin" />
        </Field>
        <Field label="Start numbering at" hint="The first page of the document gets this number">
          <NumberInput value={o.start} onChange={(v) => set('start', Math.round(v))} min={0} max={99999} />
        </Field>
        <RangeField value={o.range} onChange={(v) => set('range', v)} count={count} />
      </Split>
    </Dialog>
  );
}

/* ---------- Bates numbering ---------- */

interface Bates extends Layout {
  prefix: string;
  digits: number;
  start: number;
  position: SlotKey;
  range: string;
}

let lastBates: Bates = { prefix: '', digits: 6, start: 1, position: 'br', size: 10, top: 12, bottom: 12, side: 15, range: '' };

const batesLabel = (o: Bates, seq: number) => o.prefix + String(Math.max(0, o.start + seq)).padStart(o.digits, '0');

export async function applyBates(doc: PDFDocument, o: Bates, targets: Target[]) {
  await drawSlots(doc, targets, o, (slot, t) => (slot === o.position ? batesLabel(o, t.seq) : ''));
}

function BatesDialog({ close }: { close: (o?: Bates) => void }) {
  const count = state().pages.length;
  const [o, setO] = useState(() => ({ ...lastBates, range: selectedRangeText() }));
  const set = <K extends keyof Bates>(k: K, v: Bates[K]) => setO((p) => ({ ...p, [k]: v }));
  const targets = parsePageRange(o.range, count);
  const ready = !!targets?.length && o.digits >= 1 && o.digits <= 12 && o.start >= 0 && o.size > 0;
  return (
    <Dialog
      title="Add Bates numbering"
      width={700}
      onClose={() => close()}
      onSubmit={() => {
        lastBates = o;
        close(o);
      }}
      submitLabel="Add Bates numbering"
      submitDisabled={!ready}
    >
      <Split
        preview={
          <PagePreview index={targets?.[0] ?? 0} deps={[JSON.stringify(o)]} build={(doc, real) => (ready ? applyBates(doc, o, [{ at: 0, seq: 0, real }]) : undefined)} caption={`First number: ${batesLabel(o, 0)}`} />
        }
      >
        <Field label="Prefix" hint="Optional text before the number, for example CASE-">
          <TextInput value={o.prefix} onChange={(v) => set('prefix', v)} autoFocus />
        </Field>
        <Field label="Digits" hint="Numbers are padded with zeros to this length">
          <NumberInput value={o.digits} onChange={(v) => set('digits', Math.round(v))} min={1} max={12} />
        </Field>
        <Field label="Start number">
          <NumberInput value={o.start} onChange={(v) => set('start', Math.round(v))} min={0} max={999999999} />
        </Field>
        <Field label="Position">
          <Select value={o.position} onChange={(v) => set('position', v)} options={SLOT_OPTIONS} />
        </Field>
        <Field label="Font size">
          <Num value={o.size} onChange={(v) => set('size', v)} min={4} max={72} unit="pt" label="Font size" />
        </Field>
        <Field label="Top margin">
          <Num value={o.top} onChange={(v) => set('top', v)} min={0} max={100} unit="mm" label="Top margin" />
        </Field>
        <Field label="Bottom margin">
          <Num value={o.bottom} onChange={(v) => set('bottom', v)} min={0} max={100} unit="mm" label="Bottom margin" />
        </Field>
        <Field label="Side margin">
          <Num value={o.side} onChange={(v) => set('side', v)} min={0} max={100} unit="mm" label="Side margin" />
        </Field>
        <RangeField value={o.range} onChange={(v) => set('range', v)} count={count} />
      </Split>
    </Dialog>
  );
}

const feature: Feature = {
  id: 'header-footer',
  commands: [
    {
      id: 'headerFooter.add',
      title: 'Add header and footer',
      description: 'Put page numbers, the date or a file name at the top or bottom of each page',
      group: 'edit',
      icon: PanelBottom,
      keywords: 'page numbers print numbering footer header date',
      run: async () => {
        const o = await openDialog<HF>((close) => <HeaderFooterDialog close={close} />);
        if (!o) return;
        const total = state().pages.length;
        const idx = parsePageRange(o.range, total) ?? [];
        const ok = await transformDocument('Adding header and footer', (doc) =>
          applyHeaderFooter(doc, o, idx.map((at, seq) => ({ at, seq, real: at })), total),
        );
        if (ok) notify(`Header and footer added to ${idx.length} ${idx.length === 1 ? 'page' : 'pages'}`);
      },
    },
    {
      id: 'headerFooter.bates',
      title: 'Add Bates numbering',
      description: 'Number every page with a running serial number, like CASE-000001',
      group: 'edit',
      icon: Hash,
      keywords: 'bates legal serial stamp number',
      run: async () => {
        const o = await openDialog<Bates>((close) => <BatesDialog close={close} />);
        if (!o) return;
        const idx = parsePageRange(o.range, state().pages.length) ?? [];
        const ok = await transformDocument('Adding Bates numbers', (doc) => applyBates(doc, o, idx.map((at, seq) => ({ at, seq, real: at }))));
        if (ok) notify(`Bates numbers added to ${idx.length} ${idx.length === 1 ? 'page' : 'pages'}`);
      },
    },
  ],
};

export default feature;
