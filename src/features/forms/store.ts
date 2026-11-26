// Form state: what fields each source file has (read once from pdf.js) and the values
// the user has typed but not yet written into the file. Values are keyed by source id
// and field name, so every widget of one field shows the same value, and undoing a
// document change (which swaps the source back) brings the matching values back too.
import { create } from 'zustand';
import { getSource, state } from '../app';

export type Kind = 'text' | 'check' | 'radio' | 'combo' | 'list' | 'sig';
/** text, combo, check and radio values are strings ('Off' = unchecked); list boxes use string[] */
export type Val = string | string[];

export interface Option {
  value: string;
  label: string;
}

/** One widget (the visible box) of a field, in PDF user space of its source page. */
export interface Widget {
  id: string;
  /** page index inside the source file */
  page: number;
  name: string;
  kind: Kind;
  rect: [number, number, number, number];
  /** the widget's own rotation (/MK /R), degrees counter-clockwise */
  rotation: number;
  label: string;
  readOnly: boolean;
  required: boolean;
  multiLine: boolean;
  password: boolean;
  comb: boolean;
  maxLen: number;
  /** 0 left, 1 centre, 2 right */
  align: number;
  /** points; 0 = automatic */
  fontSize: number;
  /** border width in points */
  border: number;
  color: string | null;
  /** check box / radio button: the value this widget stands for when on */
  onValue: string;
  options: Option[];
  multi: boolean;
  editable: boolean;
}

export interface FieldMeta {
  name: string;
  kind: Kind;
  /** value in the file */
  value: Val;
  readOnly: boolean;
  required: boolean;
  options: Option[];
  /** on-values of the widgets (check boxes and radio buttons) */
  onValues: string[];
}

export interface SourceForm {
  widgets: Widget[];
  byPage: Map<number, Widget[]>;
  fields: Map<string, FieldMeta>;
}

interface FormState {
  forms: Record<string, SourceForm>;
  values: Record<string, Record<string, Val>>;
  highlight: boolean;
  /** focus this widget as soon as its page layer is mounted */
  focusReq: { key: string; id: string } | null;
  setValue: (srcId: string, name: string, v: Val) => void;
}

export const useForms = create<FormState>((set, get) => ({
  forms: {},
  values: {},
  highlight: true,
  focusReq: null,
  setValue: (srcId, name, v) => {
    const cur = get().values[srcId] ?? {};
    set({ values: { ...get().values, [srcId]: { ...cur, [name]: v } } });
    state().markDirty();
  },
}));

export const forms = () => useForms.getState();

/** The page tool of "Prepare a form" (its code lives in Prepare.tsx and loads on first use). */
export const PREPARE_TOOL = 'forms.prepare';

const EDIT_FLAG = 1 << 18;

const toHex = (c: ArrayLike<number> | null | undefined) =>
  c && c.length >= 3 ? `rgb(${c[0]} ${c[1]} ${c[2]})` : null;

const str = (v: unknown): string => (typeof v === 'string' ? v : Array.isArray(v) ? String(v[0] ?? '') : v == null ? '' : String(v));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toWidget(a: any, page: number): Widget | null {
  if (a.subtype !== 'Widget' || !a.fieldName || a.hidden) return null;
  let kind: Kind;
  if (a.fieldType === 'Tx') kind = 'text';
  else if (a.fieldType === 'Ch') kind = a.combo ? 'combo' : 'list';
  else if (a.fieldType === 'Sig') kind = 'sig';
  else if (a.fieldType === 'Btn' && a.checkBox) kind = 'check';
  else if (a.fieldType === 'Btn' && a.radioButton) kind = 'radio';
  else return null;
  const options: Option[] = Array.isArray(a.options)
    ? a.options.map((o: { exportValue?: unknown; displayValue?: unknown }) => ({
        value: str(o.exportValue ?? o.displayValue),
        label: str(o.displayValue ?? o.exportValue),
      }))
    : [];
  const full = a.fieldName as string;
  return {
    id: String(a.id),
    page,
    name: full,
    kind,
    rect: a.rect,
    rotation: a.rotation ?? 0,
    label: (typeof a.alternativeText === 'string' && a.alternativeText.trim()) || full.split('.').pop() || full,
    readOnly: !!a.readOnly,
    required: !!a.required,
    multiLine: !!a.multiLine,
    password: !!a.password,
    comb: !!a.comb,
    maxLen: a.maxLen ?? 0,
    align: a.textAlignment ?? 0,
    fontSize: a.defaultAppearanceData?.fontSize ?? 0,
    border: a.borderStyle?.width ?? 1,
    color: toHex(a.defaultAppearanceData?.fontColor),
    onValue: kind === 'check' ? str(a.exportValue) : kind === 'radio' ? str(a.buttonValue) : '',
    options,
    multi: !!a.multiSelect,
    editable: kind === 'combo' && !!((a.fieldFlags ?? 0) & EDIT_FLAG),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fileValue(a: any, kind: Kind): Val {
  const v = a.fieldValue;
  if (kind === 'list') return Array.isArray(v) ? v.map(str) : v ? [str(v)] : [];
  if (kind === 'check' || kind === 'radio') return str(v) || 'Off';
  return str(v);
}

const scans = new Map<string, Promise<SourceForm | null>>();

/** Reads every widget of a source file once. Safe to call often. */
export function scanSource(srcId: string): Promise<SourceForm | null> {
  let p = scans.get(srcId);
  if (!p) {
    p = (async () => {
      const pdf = getSource(srcId).pdf;
      const widgets: Widget[] = [];
      const byPage = new Map<number, Widget[]>();
      const fields = new Map<string, FieldMeta>();
      for (let i = 0; i < pdf.numPages; i++) {
        const annots = await (await pdf.getPage(i + 1)).getAnnotations();
        const mine: Widget[] = [];
        for (const a of annots) {
          const w = toWidget(a, i);
          if (!w) continue;
          mine.push(w);
          let f = fields.get(w.name);
          if (!f) {
            f = { name: w.name, kind: w.kind, value: fileValue(a, w.kind), readOnly: w.readOnly, required: w.required, options: w.options, onValues: [] };
            fields.set(w.name, f);
          }
          if (w.onValue && !f.onValues.includes(w.onValue)) f.onValues.push(w.onValue);
        }
        if (mine.length) byPage.set(i, mine);
        widgets.push(...mine);
      }
      const form: SourceForm = { widgets, byPage, fields };
      useForms.setState((s) => ({ forms: { ...s.forms, [srcId]: form } }));
      return form;
    })().catch((e) => {
      console.error('forms: could not read fields', e);
      scans.delete(srcId);
      return null;
    });
    scans.set(srcId, p);
  }
  return p;
}

export function resetForms() {
  scans.clear();
  useForms.setState({ forms: {}, values: {}, highlight: true, focusReq: null });
}

/** The value a field shows now: typed value, else the one in the file. */
export function currentValue(srcId: string, f: FieldMeta): Val {
  const v = useForms.getState().values[srcId]?.[f.name];
  return v === undefined ? f.value : v;
}

export const isEmpty = (v: Val) => (Array.isArray(v) ? v.length === 0 : v === '' || v === 'Off');

/** Fillable fields of the open document's sources (one entry per source and field). */
export function docFields(): { srcId: string; field: FieldMeta }[] {
  const out: { srcId: string; field: FieldMeta }[] = [];
  const s = useForms.getState();
  for (const srcId of new Set(state().pages.map((p) => p.srcId))) {
    const form = s.forms[srcId];
    if (!form) continue;
    for (const field of form.fields.values()) out.push({ srcId, field });
  }
  return out;
}

export const hasAnyField = () => docFields().length > 0;
export const hasFillable = () => docFields().some(({ field }) => field.kind !== 'sig' && !field.readOnly);
export const hasPending = () => {
  const v = useForms.getState().values;
  return state().pages.some((p) => Object.keys(v[p.srcId] ?? {}).length > 0);
};

/** A PDF rectangle in viewport coordinates (at the viewport's scale): [x1, y1, x2, y2]. */
export function viewRect(unit: { convertToViewportPoint: (x: number, y: number) => number[] }, r: number[]): [number, number, number, number] {
  const [ax, ay] = unit.convertToViewportPoint(r[0], r[1]);
  const [bx, by] = unit.convertToViewportPoint(r[2], r[3]);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}

export const focusable = (w: Widget) => !w.readOnly && w.kind !== 'sig';

/** Largest size, in points, an "automatic size" single-line field is drawn at (screen and file). */
export const AUTO_MAX_PT = 12;

/**
 * Font size, in points, of an automatic-size single-line field `heightPt` tall: about
 * 0.6 of its height, never above AUTO_MAX_PT. A field whose /DA asks for a size keeps it.
 */
export const autoFontPt = (heightPt: number) => Math.max(4, Math.min(heightPt * 0.6, AUTO_MAX_PT));

/** Where a saved value starts inside its widget, in points from the edge: border plus one point (as the appearance writer draws it). */
export const textInset = (borderPt: number) => borderPt + 1;

/** DOM id of a widget control on one displayed page. */
export const controlId = (pageKey: string, widgetId: string) => `kf-${pageKey}-${widgetId.replace(/[^\w-]/g, '_')}`;

/**
 * Moves the keyboard focus to the next (dir 1) or previous (dir -1) field in document
 * order, across pages. A radio group is one stop. Returns false at either end.
 */
export function moveFocus(pageKey: string, widget: Widget, dir: 1 | -1): boolean {
  const s = state();
  const fs = useForms.getState();
  const seq: { key: string; pi: number; w: Widget; srcId: string }[] = [];
  s.pages.forEach((p, pi) => {
    const list = fs.forms[p.srcId]?.byPage.get(p.index) ?? [];
    const seen = new Set<string>();
    for (const w of list) {
      if (!focusable(w)) continue;
      if (w.kind === 'radio') {
        if (seen.has(w.name)) continue;
        seen.add(w.name);
      }
      seq.push({ key: p.key, pi, w, srcId: p.srcId });
    }
  });
  const at = seq.findIndex((e) => e.key === pageKey && (e.w.id === widget.id || (widget.kind === 'radio' && e.w.kind === 'radio' && e.w.name === widget.name)));
  const next = at < 0 ? undefined : seq[at + dir];
  if (!next) return false;
  let target = next.w;
  if (target.kind === 'radio') {
    // land on the chosen button of the group, as native radio groups do
    const f = fs.forms[next.srcId]?.fields.get(target.name);
    const v = f ? currentValue(next.srcId, f) : 'Off';
    const page = s.pages[next.pi];
    const chosen = (fs.forms[next.srcId]?.byPage.get(page.index) ?? []).find((w) => w.name === target.name && w.onValue === v);
    if (chosen) target = chosen;
  }
  const el = document.getElementById(controlId(next.key, target.id));
  if (el) {
    el.focus();
  } else {
    useForms.setState({ focusReq: { key: next.key, id: target.id } });
    s.goTo(next.pi);
  }
  return true;
}
