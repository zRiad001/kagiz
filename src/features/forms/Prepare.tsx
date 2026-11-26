// "Prepare a form": drag a box on the page to add a text field, check box, dropdown
// or signature box. Each new field is one undoable document change.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { Signature, SquareCheck, SquareChevronDown, SquarePen, TextCursorInput, type LucideIcon } from 'lucide-react';
import { degrees, PDFHexString, PDFName, PDFNumber, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import type { PageLayerProps } from '../api';
import { Button, Checkbox, Dialog, Field, TextInput, notify, openDialog, state, transformDocument, useStore } from '../app';
import { docFields, PREPARE_TOOL, viewRect, type Widget } from './store';
import '../redact/modebar.css';
import './forms.css';

export { PREPARE_TOOL };

type NewKind = 'text' | 'check' | 'combo' | 'sig';

const KINDS: { value: NewKind; label: string; noun: string; base: string }[] = [
  { value: 'text', label: 'Text field', noun: 'text field', base: 'Text' },
  { value: 'check', label: 'Check box', noun: 'check box', base: 'Check box' },
  { value: 'combo', label: 'Dropdown', noun: 'dropdown', base: 'Dropdown' },
  { value: 'sig', label: 'Signature', noun: 'signature box', base: 'Signature' },
];

// remembered for the session
let lastKind: NewKind = 'text';
let lastMultiline = false;
let lastChoices = 'Option 1\nOption 2\nOption 3';

export function startPrepare() {
  state().setTool(PREPARE_TOOL);
}

const KIND_ICON: Record<NewKind, LucideIcon> = {
  text: TextCursorInput,
  check: SquareCheck,
  combo: SquareChevronDown,
  sig: Signature,
};

/**
 * The bar shown while the prepare tool is on: the same docked mode bar as Redact,
 * Measure and Edit text (title | tools | hint | Done).
 */
export function PrepareBar() {
  const tool = useStore((s) => s.tool);
  const mode = useStore((s) => s.mode);
  const hasDoc = useStore((s) => s.pages.length > 0);
  const [kind, setKind] = useState<NewKind>(lastKind);
  const active = tool === PREPARE_TOOL;

  // fields are drawn on the reading view only
  useEffect(() => {
    if (active && (mode !== 'read' || !hasDoc)) state().setTool('select');
  }, [active, mode, hasDoc]);

  if (!active || mode !== 'read' || !hasDoc) return null;
  const noun = KINDS.find((k) => k.value === kind)!.noun;
  return (
    <div className="mode-bar kf-prepbar" role="toolbar" aria-label="Prepare a form">
      <span className="mode-title">
        <SquarePen size={17} aria-hidden />
        Prepare a form
      </span>
      <span className="sep" aria-hidden />
      {KINDS.map((k) => (
        <Button
          key={k.value}
          variant="quiet"
          className="mode-tool"
          icon={KIND_ICON[k.value]}
          aria-pressed={kind === k.value}
          onClick={() => {
            lastKind = k.value;
            setKind(k.value);
          }}
        >
          {k.label}
        </Button>
      ))}
      <span className="mode-hint">Drag a box on the page to add a {noun}, or click for the usual size.</span>
      <Button variant="primary" onClick={() => state().setTool('select')} title="Finish preparing the form (Esc)">
        Done
      </Button>
    </div>
  );
}

const usedNames = () => new Set(docFields().map(({ field }) => field.name));

function uniqueName(base: string) {
  const used = usedNames();
  for (let i = 1; ; i++) if (!used.has(`${base} ${i}`)) return `${base} ${i}`;
}

interface Spec {
  name: string;
  multiline: boolean;
  choices: string[];
}

function NewFieldDialog({ kind, close }: { kind: NewKind; close: (s?: Spec) => void }) {
  const meta = KINDS.find((k) => k.value === kind)!;
  const [name, setName] = useState(() => uniqueName(meta.base));
  const [multiline, setMultiline] = useState(lastMultiline);
  const [choices, setChoices] = useState(lastChoices);
  const taken = usedNames().has(name.trim());
  const list = choices
    .split('\n')
    .map((c) => c.trim())
    .filter(Boolean);
  const bad = !name.trim() || taken || name.includes('.') || (kind === 'combo' && !list.length);
  return (
    <Dialog
      title={`Add ${meta.noun}`}
      submitLabel={`Add ${meta.noun}`}
      submitDisabled={bad}
      onClose={() => close()}
      onSubmit={() => {
        lastMultiline = multiline;
        lastChoices = choices;
        close({ name: name.trim(), multiline, choices: [...new Set(list)] });
      }}
    >
      <Field label="Name" hint={taken ? 'Another field already has this name.' : name.includes('.') ? 'A name cannot contain a full stop.' : 'Shown to people filling the form and used in exported data.'}>
        <TextInput value={name} onChange={setName} invalid={taken || name.includes('.')} autoFocus />
      </Field>
      {kind === 'text' && <Checkbox checked={multiline} onChange={setMultiline} label="Allow several lines" />}
      {kind === 'combo' && (
        <Field label="Choices" hint="One per line">
          <TextInput value={choices} onChange={setChoices} multiline rows={4} invalid={!list.length} />
        </Field>
      )}
    </Dialog>
  );
}

function addSignature(doc: PDFDocument, page: PDFPage, name: string, rect: number[], rot: number) {
  const ctx = doc.context;
  const form = doc.getForm();
  const dict = ctx.obj({
    Type: 'Annot',
    Subtype: 'Widget',
    FT: 'Sig',
    F: 4,
    Rect: rect,
    P: page.ref,
  });
  dict.set(PDFName.of('T'), PDFHexString.fromText(name));
  if (rot) dict.set(PDFName.of('MK'), ctx.obj({ R: PDFNumber.of(rot) }));
  const ref = ctx.register(dict);
  page.node.addAnnot(ref);
  form.acroForm.addField(ref);
}

async function addField(kind: NewKind, spec: Spec, pageIndex: number, rect: [number, number, number, number], rot: number) {
  const [x0, y0, x1, y1] = rect;
  const meta = KINDS.find((k) => k.value === kind)!;
  const ok = await transformDocument(`Adding ${meta.noun}`, (doc) => {
    const page = doc.getPage(pageIndex);
    const form = doc.getForm();
    const w = x1 - x0;
    const h = y1 - y0;
    // pdf-lib takes the size along the text direction; the exact box is set right after
    const swap = rot % 180 === 90;
    const opts = { x: x0, y: y0, width: swap ? h : w, height: swap ? w : h, rotate: degrees(rot), borderWidth: 1 };
    let field;
    if (kind === 'text') {
      field = form.createTextField(spec.name);
      if (spec.multiline) field.enableMultiline();
      field.addToPage(page, opts);
    } else if (kind === 'check') {
      field = form.createCheckBox(spec.name);
      field.addToPage(page, opts);
    } else if (kind === 'combo') {
      field = form.createDropdown(spec.name);
      field.addOptions(spec.choices);
      field.addToPage(page, opts);
    } else {
      addSignature(doc, page, spec.name, [x0, y0, x1, y1], rot);
      return;
    }
    const widgets = field.acroField.getWidgets();
    widgets[widgets.length - 1]?.setRectangle({ x: x0, y: y0, width: w, height: h });
    // pdf-lib fixes the size it guessed for the empty box (often 20 pt and more) in /DA;
    // make it "automatic" instead, which the form layer and the saved value draw at a sane size
    if (kind === 'text' || kind === 'combo') {
      const da = field.acroField.getDefaultAppearance();
      if (da) field.acroField.setDefaultAppearance(da.replace(/(-?\d*\.?\d+)\s+Tf/, '0 Tf'));
    }
  });
  if (ok) notify(`${meta.label} added`);
}

/** Captures the pointer on a page while the prepare tool is on. */
export function PrepareLayer({ page, index, unit, scale, proxy, widgets }: PageLayerProps & { widgets: Widget[] }) {
  const root = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  const local = (e: RPointerEvent) => {
    const r = root.current!.getBoundingClientRect();
    return { x: Math.min(Math.max(e.clientX - r.left, 0), r.width), y: Math.min(Math.max(e.clientY - r.top, 0), r.height) };
  };

  const finish = async (d: NonNullable<typeof drag>) => {
    setDrag(null);
    const kind = lastKind;
    let left = Math.min(d.x0, d.x1);
    let top = Math.min(d.y0, d.y1);
    let wPx = Math.abs(d.x1 - d.x0);
    let hPx = Math.abs(d.y1 - d.y0);
    // a click instead of a drag places a box of a sensible default size
    if (wPx < 6 && hPx < 6) {
      const [dw, dh] = kind === 'check' ? [14, 14] : kind === 'sig' ? [180, 48] : [180, 22];
      const rotated = unit.rotation % 180 === 90;
      wPx = (rotated ? dh : dw) * scale;
      hPx = (rotated ? dw : dh) * scale;
      left = Math.min(left, root.current!.clientWidth - wPx);
      top = Math.min(top, root.current!.clientHeight - hPx);
    }
    const [ax, ay] = unit.convertToPdfPoint(left / scale, top / scale);
    const [bx, by] = unit.convertToPdfPoint((left + wPx) / scale, (top + hPx) / scale);
    const rect: [number, number, number, number] = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
    const spec = await openDialog<Spec>((close) => <NewFieldDialog kind={kind} close={close} />);
    if (!spec) return;
    const rot = (proxy.rotate + page.rot) % 360;
    await addField(kind, spec, index, rect, rot);
  };

  return (
    <div
      ref={root}
      className="page-layer kf-prep"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        try {
          root.current?.setPointerCapture(e.pointerId);
        } catch {
          /* capture is a nicety */
        }
        const p = local(e);
        setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
      }}
      onPointerMove={(e) => {
        if (!drag) return;
        const p = local(e);
        setDrag({ ...drag, x1: p.x, y1: p.y });
      }}
      onPointerUp={() => {
        if (drag) void finish(drag);
      }}
      onPointerCancel={() => setDrag(null)}
    >
      {widgets.map((w) => {
        const [x1, y1, x2, y2] = viewRect(unit, w.rect);
        const style = {
          left: Math.min(x1, x2) * scale,
          top: Math.min(y1, y2) * scale,
          width: Math.abs(x2 - x1) * scale,
          height: Math.abs(y2 - y1) * scale,
        };
        return (
          <div key={w.id} className="kf-prep-field" style={style} title={w.name}>
            <span>{w.name}</span>
          </div>
        );
      })}
      {drag && (
        <div
          className="kf-prep-draw"
          style={{
            left: Math.min(drag.x0, drag.x1),
            top: Math.min(drag.y0, drag.y1),
            width: Math.abs(drag.x1 - drag.x0),
            height: Math.abs(drag.y1 - drag.y0),
          }}
        />
      )}
    </div>
  );
}
