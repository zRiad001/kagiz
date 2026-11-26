// Annotations made in this session. Geometry is kept in PDF user space (points,
// origin bottom-left), so a mark stays glued to its place however the page is
// rotated or zoomed, and can be written into the file without conversion.
//
// Adding a kind:
//   1. add it to AnnotKind (and to BOXED below if it is a rectangle placed on the page),
//   2. draw it in AnnotLayer (`frameStyle` positions any boxed kind upright),
//   3. add a writer to WRITERS in engine/annotWrite.ts,
//   4. add its entries to DEFAULT_STYLES, KIND_LABEL, Dock's TOOL_DEFS and FIELDS.
// Moving, deleting, undo, reopening (engine/annotRead.ts) and the comments panel then work as is.
import { create } from 'zustand';
import { fitText } from './engine/fonts';
// type only: store.ts imports this file, so the store is handed over at runtime (bindStore)
import type { useStore } from './store';

export type AnnotKind =
  | 'highlight'
  | 'underline'
  | 'strike'
  | 'ink'
  | 'rect'
  | 'ellipse'
  | 'cloud'
  | 'polygon'
  | 'line'
  | 'arrow'
  | 'polyline'
  | 'text'
  | 'callout'
  | 'note'
  | 'stamp';
export type Tool = 'select' | 'eraser' | AnnotKind;

export interface Annot {
  id: string;
  pageKey: string;
  kind: AnnotKind;
  /** #rrggbb: stroke colour, text colour for text boxes, icon colour for notes */
  color: string;
  /** stroke width in points (ink, shapes, text box border; 0 = no border) */
  width: number;
  /** 0..1, default 1 */
  opacity?: number;
  /** #rrggbb interior colour (rectangle, ellipse, cloud, polygon, text box), none when absent */
  fill?: string | null;
  /** text markup: one quad per line, corners as [BL, BR, TR, TL] */
  quads?: number[][];
  /** ink: one flat [x, y, x, y, ...] list per stroke */
  paths?: number[][];
  /**
   * rect, ellipse, cloud, line, arrow: [x0, y0, x1, y1] (opposite corners, or start and end);
   * polygon, polyline: every vertex [x, y, x, y, ...]; callout: the leader's tip [x, y]
   */
  pts?: number[];
  /** text, callout, note, stamp: the frame [x0, y0, x1, y1], x0 < x1, y0 < y1 */
  box?: number[];
  /**
   * page view rotation (0, 90, 180, 270) the frame's content was made upright for:
   * text typed on a page shown rotated reads upright in that view and in the saved file
   */
  rot?: number;
  /** text, callout, note: the text */
  text?: string;
  /** text, callout: font size in points */
  size?: number;
  /** text, callout: true after the user set the width (lines wrap); otherwise the box grows with the text */
  wrap?: boolean;
  /** stamp: a picture (photo, scan, signature). PNG keeps its transparency in the file. */
  image?: StampImage;
  /** stamp: vector artwork (ready-made stamps, tick and cross marks), drawn to fill the frame */
  art?: Art;
  /** stamp: what it is, for lists ('Signature', 'Approved stamp', 'Image') */
  label?: string;
  /** highlight, underline, strikethrough: a short excerpt of the marked text, for lists */
  excerpt?: string;
}

/** Longest excerpt kept with a text markup annotation, in characters. */
export const EXCERPT_MAX = 120;

/** Selected text tidied into a one-line excerpt (whitespace folded, cut with an ellipsis). */
export function makeExcerpt(raw: string): string | undefined {
  const t = raw.replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  return t.length > EXCERPT_MAX ? `${t.slice(0, EXCERPT_MAX - 1).trimEnd()}…` : t;
}

export interface StampImage {
  bytes: Uint8Array;
  type: 'png' | 'jpeg';
}

/** One filled and/or stroked outline of an artwork; strokes have round caps and joins. */
export interface ArtPath {
  /** absolute SVG path data with M L Q C Z only, y axis pointing UP (as in PDF) */
  d: string;
  fill?: string;
  stroke?: string;
  width?: number;
}

/** Vector artwork in its own w x h space (y up); it is stretched to the annotation's frame. */
export interface Art {
  w: number;
  h: number;
  paths: ArtPath[];
}

export const MARKUP: AnnotKind[] = ['highlight', 'underline', 'strike'];
/** made by pressing and dragging */
export const DRAGGED: AnnotKind[] = ['ink', 'rect', 'ellipse', 'cloud', 'line', 'arrow'];
/** made by clicking vertices, double-click finishes */
export const CLICKED: AnnotKind[] = ['polygon', 'polyline'];
/** made by one click that places a frame */
export const PLACED: AnnotKind[] = ['text', 'callout', 'note'];
/** kinds whose geometry is a `box` frame */
export const BOXED: AnnotKind[] = ['text', 'callout', 'note', 'stamp'];
/** kinds with editable text */
export const TEXTUAL: AnnotKind[] = ['text', 'callout', 'note'];
/** kinds with an interior that can be filled */
export const FILLABLE: AnnotKind[] = ['rect', 'ellipse', 'cloud', 'polygon', 'text', 'callout'];

// The store's tool is a plain string: other features have pointer tools of their own.
const has = (list: AnnotKind[], t: string) => (list as string[]).includes(t);
export const isMarkup = (t: string) => has(MARKUP, t);
export const isDrawing = (t: string) => has(DRAGGED, t);
export const isClicked = (t: string) => has(CLICKED, t);
export const isPlaced = (t: string) => has(PLACED, t);
export const isBoxed = (t: string) => has(BOXED, t);
export const isTextual = (t: string) => has(TEXTUAL, t);
export const isAnnotTool = (t: string) => t === 'eraser' || t === 'stamp' || has([...MARKUP, ...DRAGGED, ...CLICKED, ...PLACED], t);

export const COLORS = ['#ffd83d', '#7fe3a1', '#ff9dbb', '#7cbcff', '#e5484d', '#191d1c'];
export const DEFAULT_MARK = COLORS[0];
export const DEFAULT_STROKE = COLORS[4];

export const hexToRgb = (hex: string): [number, number, number] => {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
};

/** Where the line sits inside a markup quad, as a fraction from its bottom edge. */
export const LINE_AT = { underline: 0.1, strike: 0.42 } as const;

/** The two barbs of an arrow head ending at (x1, y1). */
export function arrowHead(x0: number, y0: number, x1: number, y1: number, size: number): number[][] {
  const a = Math.atan2(y1 - y0, x1 - x0);
  const spread = 0.45;
  return [a + Math.PI - spread, a + Math.PI + spread].map((t) => [x1 + Math.cos(t) * size, y1 + Math.sin(t) * size]);
}

export const headSize = (width: number) => Math.max(7, width * 4.5);

/** Size of a sticky note icon, in points. */
export const NOTE_SIZE = 20;

let idSeq = 0;
export const newId = () => `a${Date.now().toString(36)}${(idSeq++).toString(36)}`;

/* ---------- geometry ---------- */

export function bounds(points: number[], pad = 0): number[] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i + 1 < points.length; i += 2) {
    x0 = Math.min(x0, points[i]);
    x1 = Math.max(x1, points[i]);
    y0 = Math.min(y0, points[i + 1]);
    y1 = Math.max(y1, points[i + 1]);
  }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

/**
 * The upright frame of a boxed annotation: content is drawn in "frame space"
 * (u to the right, v up, origin at the frame's lower left as seen upright) and
 * mapped to user space by [c s -s c ox oy] (a PDF `cm`).
 */
export interface Frame {
  ox: number;
  oy: number;
  tw: number;
  th: number;
  c: number;
  s: number;
}

const trig = (rot: number) => {
  const r = ((rot % 360) + 360) % 360;
  return r === 90 ? [0, 1] : r === 180 ? [-1, 0] : r === 270 ? [0, -1] : [1, 0];
};

export function frameOf(box: number[], rot = 0): Frame {
  const [x0, y0, x1, y1] = box;
  const [c, s] = trig(rot);
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (s === 1) return { ox: x1, oy: y0, tw: bh, th: bw, c, s };
  if (c === -1) return { ox: x1, oy: y1, tw: bw, th: bh, c, s };
  if (s === -1) return { ox: x0, oy: y1, tw: bh, th: bw, c, s };
  return { ox: x0, oy: y0, tw: bw, th: bh, c, s };
}

/** Frame space to user space. */
export const fromFrame = (f: Frame, u: number, v: number): [number, number] => [f.ox + f.c * u - f.s * v, f.oy + f.s * u + f.c * v];
/** User space to frame space. */
export const toFrame = (f: Frame, x: number, y: number): [number, number] => [
  f.c * (x - f.ox) + f.s * (y - f.oy),
  -f.s * (x - f.ox) + f.c * (y - f.oy),
];

/** The box of a frame tw x th whose upper left corner (as seen upright) is at (ax, ay). */
export function boxAt(ax: number, ay: number, tw: number, th: number, rot = 0): number[] {
  const [c, s] = trig(rot);
  const ox = ax + s * th;
  const oy = ay - c * th;
  const f: Frame = { ox, oy, tw, th, c, s };
  return bounds([...fromFrame(f, 0, 0), ...fromFrame(f, tw, 0), ...fromFrame(f, 0, th), ...fromFrame(f, tw, th)]);
}

/** Upper left corner of a frame (as seen upright), in user space. */
export const topLeft = (box: number[], rot = 0) => {
  const f = frameOf(box, rot);
  return fromFrame(f, 0, f.th);
};

/** Where a callout's leader meets its frame: the middle of the side facing the tip. */
export function calloutJoint(box: number[], tip: number[]): number[] {
  const [x0, y0, x1, y1] = box;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const dx = tip[0] - cx;
  const dy = tip[1] - cy;
  if (Math.abs(dx) / Math.max(1, x1 - x0) > Math.abs(dy) / Math.max(1, y1 - y0)) return [dx > 0 ? x1 : x0, cy];
  return [cx, dy > 0 ? y1 : y0];
}

/**
 * A cloud outline around a rectangle: a start point and cubic segments
 * [c1x, c1y, c2x, c2y, x, y], all in the same space as the input.
 */
export function cloudPath(pts: number[], width: number): { start: number[]; segs: number[][] } {
  const x0 = Math.min(pts[0], pts[2]);
  const x1 = Math.max(pts[0], pts[2]);
  const y0 = Math.min(pts[1], pts[3]);
  const y1 = Math.max(pts[1], pts[3]);
  const corners = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const per = 2 * (x1 - x0 + y1 - y0);
  const chord = 9 + width * 3;
  const count = Math.max(4, Math.round(per / chord));
  const at = (d: number) => {
    let rest = ((d % per) + per) % per;
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (rest <= len || i === 3) {
        const t = len ? Math.min(1, rest / len) : 0;
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      }
      rest -= len;
    }
    return corners[0];
  };
  const points = Array.from({ length: count }, (_, i) => at((i * per) / count));
  const segs: number[][] = [];
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % count];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    // counter-clockwise walk: the outward normal of (dx, dy) is (dy, -dx)
    const k = 0.62;
    segs.push([a[0] + dy * k, a[1] - dx * k, b[0] + dy * k, b[1] - dx * k, b[0], b[1]]);
  }
  return { start: points[0], segs };
}

/** How far the cloud bulges out of its rectangle. */
export const cloudBulge = (width: number) => (9 + width * 3) * 0.5 + width;

/** Every point of an annotation's geometry, for its bounding box. */
export function pointsOf(a: Annot): number[] {
  const out: number[] = [];
  a.quads?.forEach((q) => out.push(...q));
  a.paths?.forEach((p) => out.push(...p));
  if (a.pts) out.push(...a.pts);
  if (a.box) out.push(...a.box);
  return out;
}

export function translate(a: Annot, dx: number, dy: number): Annot {
  const move = (p: number[]) => p.map((v, i) => v + (i % 2 ? dy : dx));
  return {
    ...a,
    ...(a.quads ? { quads: a.quads.map(move) } : {}),
    ...(a.paths ? { paths: a.paths.map(move) } : {}),
    ...(a.pts ? { pts: move(a.pts) } : {}),
    ...(a.box ? { box: move(a.box) } : {}),
  };
}

/** Markup sticks to its text and is not moved. */
export const isMovable = (a: Annot) => !isMarkup(a.kind);

export interface Handle {
  key: string;
  x: number;
  y: number;
}

/** Grab points for resizing, in user space. */
export function handlesOf(a: Annot): Handle[] {
  const p = a.pts ?? [];
  switch (a.kind) {
    case 'rect':
    case 'ellipse':
    case 'cloud':
      return [
        [0, 1],
        [2, 1],
        [2, 3],
        [0, 3],
      ].map(([i, j]) => ({ key: `c${i}${j}`, x: p[i], y: p[j] }));
    case 'line':
    case 'arrow':
    case 'polygon':
    case 'polyline': {
      const out: Handle[] = [];
      for (let i = 0; i + 1 < p.length; i += 2) out.push({ key: `p${i}`, x: p[i], y: p[i + 1] });
      return out;
    }
    case 'text':
    case 'callout': {
      if (!a.box) return [];
      const f = frameOf(a.box, a.rot);
      const [wx, wy] = fromFrame(f, 0, f.th / 2);
      const [ex, ey] = fromFrame(f, f.tw, f.th / 2);
      const out = [
        { key: 'w', x: wx, y: wy },
        { key: 'e', x: ex, y: ey },
      ];
      if (a.kind === 'callout' && p.length >= 2) out.push({ key: 'tip', x: p[0], y: p[1] });
      return out;
    }
    case 'stamp': {
      if (!a.box) return [];
      const f = frameOf(a.box, a.rot);
      return frameCorners(f).map(([u, v], i) => {
        const [x, y] = fromFrame(f, u, v);
        return { key: `k${i}`, x, y };
      });
    }
    default:
      return [];
  }
}

/** Smallest text box width, in points. */
export const MIN_TEXT_WIDTH = 24;

/** Smallest side of an image or stamp, in points. */
export const MIN_STAMP = 6;

/** Corners of a frame in frame space: lower left, lower right, upper right, upper left (as seen upright). */
const frameCorners = (f: Frame) => [
  [0, 0],
  [f.tw, 0],
  [f.tw, f.th],
  [0, f.th],
];

/**
 * The annotation with one handle dragged to (x, y) in user space. `free` lets an
 * image or stamp corner change the proportions (Shift held); otherwise they are kept.
 */
export function dragHandle(a: Annot, key: string, x: number, y: number, free = false): Annot {
  if (key[0] === 'k' && a.box) {
    const f = frameOf(a.box, a.rot);
    const cs = frameCorners(f);
    const i = +key[1];
    const [cu, cv] = cs[i];
    const [ou, ov] = cs[(i + 2) % 4]; // the opposite corner stays where it is
    const du = cu >= ou ? 1 : -1;
    const dv = cv >= ov ? 1 : -1;
    const [u, v] = toFrame(f, x, y);
    let w = Math.max(MIN_STAMP, (u - ou) * du);
    let h = Math.max(MIN_STAMP, (v - ov) * dv);
    if (!free && f.tw > 0 && f.th > 0) {
      const r = f.tw / f.th;
      if (w / h > r) h = w / r;
      else w = h * r;
    }
    const box = bounds([...fromFrame(f, ou, ov), ...fromFrame(f, ou + du * w, ov + dv * h)]);
    return { ...a, box };
  }
  if (key.startsWith('c') && a.pts) {
    const pts = [...a.pts];
    pts[+key[1]] = x;
    pts[+key[2]] = y;
    return { ...a, pts };
  }
  if (key.startsWith('p') && a.pts) {
    const pts = [...a.pts];
    const i = +key.slice(1);
    pts[i] = x;
    pts[i + 1] = y;
    return { ...a, pts };
  }
  if (key === 'tip') return { ...a, pts: [x, y] };
  if ((key === 'e' || key === 'w') && a.box) {
    const f = frameOf(a.box, a.rot);
    const [u] = toFrame(f, x, y);
    const [ax, ay] = fromFrame(f, 0, f.th);
    let box: number[];
    if (key === 'e') {
      box = boxAt(ax, ay, Math.max(MIN_TEXT_WIDTH, u), f.th, a.rot);
    } else {
      const left = Math.min(u, f.tw - MIN_TEXT_WIDTH);
      const [nx, ny] = fromFrame(f, left, f.th);
      box = boxAt(nx, ny, f.tw - left, f.th, a.rot);
    }
    return fitText({ ...a, box, wrap: true });
  }
  return a;
}

/** Distance from (x, y) to the segment a-b. */
export function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/* ---------- tool settings and editing state ---------- */

export interface Style {
  color: string;
  width: number;
  opacity: number;
  fill: string | null;
  size: number;
}

const style = (color: string, width = 2, extra: Partial<Style> = {}): Style => ({ color, width, opacity: 1, fill: null, size: 12, ...extra });

const DEFAULT_STYLES: Record<AnnotKind, Style> = {
  highlight: style(COLORS[0], 1),
  underline: style(COLORS[4], 1),
  strike: style(COLORS[4], 1),
  ink: style(COLORS[4], 2),
  rect: style(COLORS[4], 2),
  ellipse: style(COLORS[4], 2),
  cloud: style(COLORS[4], 1.5),
  polygon: style(COLORS[4], 2),
  line: style(COLORS[4], 2),
  arrow: style(COLORS[4], 2),
  polyline: style(COLORS[4], 2),
  text: style(COLORS[5], 0, { size: 12 }),
  callout: style(COLORS[5], 1, { size: 12, fill: '#ffffff' }),
  note: style(COLORS[0], 1),
  stamp: style(COLORS[5], 0),
};

export interface Editing {
  annot: Annot;
  /** not in the document yet: committing adds it */
  isNew: boolean;
}

interface AnnotUi {
  /** settings the next annotation of each kind gets (remembered for the session) */
  styles: Record<AnnotKind, Style>;
  /** the text box, callout or note whose text is being typed */
  editing: Editing | null;
  /** last tool used in each tool group of the dock */
  groupPick: Record<string, string>;
  /** what the 'stamp' tool puts down at the next click (an image, a stamp, a signature, a mark) */
  placing: Placing | null;
}

/**
 * Content waiting to be placed with the 'stamp' tool. The cursor carries a preview;
 * a click drops it at `size`, a drag sets the size (proportions kept).
 */
export interface Placing {
  image?: StampImage;
  art?: Art;
  label: string;
  /** default width and height in points */
  size: [number, number];
  /**
   * quick marks of Fill and sign: sized to the text next to the click. 'date' puts
   * today's date down as a text box.
   */
  mark?: 'tick' | 'cross' | 'dot' | 'date';
  /** stay in the tool after a placement (quick marks); otherwise return to Select */
  repeat?: boolean;
  /** which dock button armed it, so that button shows as pressed */
  source: 'image' | 'stamp' | 'sign' | 'mark';
}

export const useAnnotUi = create<AnnotUi>(() => ({
  styles: DEFAULT_STYLES,
  editing: null,
  groupPick: {},
  placing: null,
}));

export const ui = () => useAnnotUi.getState();

let storeHook: typeof useStore | null = null;
/** Called by the annotation UI modules at load time (avoids an import cycle with store.ts). */
export const bindStore = (hook: typeof useStore) => {
  storeHook = hook;
};
const app = () => storeHook!.getState();

/** Arms the 'stamp' tool with something to place; the next click on a page puts it there. */
export function beginPlacing(p: Placing) {
  commitEditing();
  const s = app();
  if (s.mode !== 'read') s.setMode('read');
  useAnnotUi.setState({ placing: p });
  s.setTool('stamp');
}

export function setStyle(kind: AnnotKind, patch: Partial<Style>) {
  useAnnotUi.setState((s) => ({ styles: { ...s.styles, [kind]: { ...s.styles[kind], ...patch } } }));
}

/** The fields of a new annotation of `kind` that come from the tool settings. */
export function styled(kind: AnnotKind): Pick<Annot, 'color' | 'width' | 'opacity' | 'fill' | 'size'> {
  const st = ui().styles[kind];
  return {
    color: st.color,
    width: st.width,
    ...(st.opacity < 1 ? { opacity: st.opacity } : {}),
    ...(has(FILLABLE, kind) && st.fill ? { fill: st.fill } : {}),
    ...(kind === 'text' || kind === 'callout' ? { size: st.size } : {}),
  };
}

/** Replaces one annotation as one undo step. */
export function replaceAnnot(next: Annot) {
  const s = app();
  if (!s.annots.some((a) => a.id === next.id)) return;
  s.editPages(
    s.pages,
    s.annots.map((a) => (a.id === next.id ? next : a)),
  );
}

export function startEditing(annot: Annot, isNew: boolean) {
  commitEditing();
  useAnnotUi.setState({ editing: { annot, isNew } });
  if (!isNew) app().selectAnnot(annot.id);
}

/** Live change of the text being typed (or its style) while editing. */
export function patchEditing(patch: Partial<Annot>) {
  const e = ui().editing;
  if (!e) return;
  const annot = { ...e.annot, ...patch };
  useAnnotUi.setState({ editing: { ...e, annot: isTextual(annot.kind) && annot.kind !== 'note' ? fitText(annot) : annot } });
}

/**
 * Ends typing: a new box is added, an edited one replaced, an emptied one removed. One undo step.
 * Like Acrobat, a note, text box or callout that was kept leaves its tool: the Select
 * tool comes back with the annotation selected, so the next click never drops another
 * one by accident. Drawing tools are not affected (they never edit text).
 */
export function commitEditing() {
  const e = ui().editing;
  if (!e) return;
  useAnnotUi.setState({ editing: null });
  const s = app();
  const a = e.annot;
  const empty = !(a.text ?? '').trim();
  const keep = (id: string) => {
    const now = app();
    if (isPlaced(now.tool)) now.setTool('select');
    app().selectAnnot(id);
  };
  if (e.isNew) {
    // an empty text box is dropped and its tool stays on for another try
    if (empty && a.kind !== 'note') return;
    s.addAnnot(a);
    keep(a.id);
    return;
  }
  const old = s.annots.find((x) => x.id === a.id);
  if (!old) return;
  if (empty && a.kind !== 'note') {
    s.removeAnnot(a.id);
    return;
  }
  if (JSON.stringify(old) !== JSON.stringify(a)) replaceAnnot(a);
  keep(a.id);
}

export function cancelEditing() {
  useAnnotUi.setState({ editing: null });
}

/**
 * Changes a style property: of the annotation being typed, else of the selected
 * annotation (one undo step), and always of the tool so the next one matches.
 */
export function applyStyle(patch: Partial<Style>) {
  const s = app();
  const e = ui().editing;
  const target = e ? e.annot : s.annots.find((a) => a.id === s.selAnnot);
  const kind = (target?.kind ?? s.tool) as AnnotKind;
  if (kind in DEFAULT_STYLES) setStyle(kind, patch);
  if (!target) return;
  const fields: Partial<Annot> = {};
  if (patch.color !== undefined) fields.color = patch.color;
  if (patch.width !== undefined) fields.width = patch.width;
  if (patch.opacity !== undefined) fields.opacity = patch.opacity;
  if (patch.fill !== undefined) fields.fill = patch.fill;
  if (patch.size !== undefined) fields.size = patch.size;
  if (e) {
    patchEditing(fields);
    return;
  }
  const next = { ...target, ...fields };
  replaceAnnot(isTextual(next.kind) && next.kind !== 'note' ? fitText(next) : next);
}

/** What the properties bar shows: the style of the target, and which fields apply. */
export function styleOf(a: Annot): Style {
  return {
    color: a.color,
    width: a.width,
    opacity: a.opacity ?? 1,
    fill: a.fill ?? null,
    size: a.size ?? 12,
  };
}

export const KIND_LABEL: Record<AnnotKind, string> = {
  highlight: 'Highlight',
  underline: 'Underline',
  strike: 'Strikethrough',
  ink: 'Pen drawing',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  cloud: 'Cloud',
  polygon: 'Polygon',
  line: 'Line',
  arrow: 'Arrow',
  polyline: 'Polyline',
  text: 'Text box',
  callout: 'Callout',
  note: 'Note',
  stamp: 'Image stamp',
};

/** What a list shows for an annotation: 'Signature', 'Approved stamp', 'Rectangle'... */
export const labelOf = (a: Annot) => a.label ?? KIND_LABEL[a.kind];
