// Changes to the content of one page of a pdf-lib document: operators are cut out of
// (or rewritten in) the content stream they live in, new drawing is appended to the
// page, and form XObjects are copied before they are changed so other pages that use
// them stay as they were.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRef, PDFStream, PDFString, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import { inv, latin1, literal, matStr, mul, num, splice, Str, type M, type Op, type Splice } from './content';
import { matchBlock, normal, type Block, type Pt, type Verdict } from './blocks';
import { embedFace, faceMetrics, measureFace, type FaceId, faceOf } from './faces';
import { dictOf, get, N, pageResources, scanPage, winAnsiCode, type Color, type FontInfo, type ImageDraw, type PageScan, type TextShow } from './interp';

export type RGB = [number, number, number];
export type Align = 'left' | 'center' | 'right';

export interface TextStyle {
  size: number;
  /** null keeps the original colour */
  color: RGB | null;
  bold: boolean;
  italic: boolean;
  align: Align;
}

export interface EditResult {
  exact: boolean;
  why?: string;
  /** set when the original font could not be reused: its name */
  substitutedFor?: string;
  /** characters no available font could draw */
  missing?: string[];
}

const decodeLatin1 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
};

function uniqueName(d: PDFDict, prefix: string): string {
  const used = new Set(d.keys().map((k) => k.decodeText()));
  for (let i = 1; ; i++) if (!used.has(`${prefix}${i}`)) return `${prefix}${i}`;
}

const colorOp = (c: Color | null, rgb: RGB | null): string => {
  if (rgb) return `${rgb.map(num).join(' ')} rg`;
  if (!c) return '0 g';
  if (c.space === 'gray') return `${num(c.c[0])} g`;
  if (c.space === 'rgb') return `${c.c.map(num).join(' ')} rg`;
  if (c.space === 'cmyk') return `${c.c.map(num).join(' ')} k`;
  return '0 g';
};

/** Every character of `text` has a WinAnsi code. */
const winAnsiBytes = (text: string): Uint8Array | null => {
  const out: number[] = [];
  for (const ch of text) {
    const c = winAnsiCode(ch);
    if (c === null) return null;
    out.push(c);
  }
  return Uint8Array.from(out);
};

/** The original font can draw new text by itself: a simple WinAnsi font that is complete. */
export const reusable = (f: FontInfo | null): f is FontInfo =>
  !!f && f.kind === 'simple' && f.winAnsi && f.widthsKnown && (!!f.std14 || (f.embedded && !f.subset));

export class PageEdit {
  readonly scan: PageScan;
  private splices = new Map<number, Splice[]>();
  /** new XObjects a form stream needs in its own resources */
  private formXObjects = new Map<number, Map<string, PDFRef>>();
  private additions: string[] = [];
  private ownRes: PDFDict | null = null;

  constructor(
    readonly doc: PDFDocument,
    readonly pageIndex: number,
  ) {
    this.scan = scanPage(doc, pageIndex);
  }

  /** The page's resources, copied so that pages sharing them are not affected. */
  private resources(): PDFDict {
    if (this.ownRes) return this.ownRes;
    const ctx = this.doc.context;
    const cur = pageResources(this.doc, this.pageIndex);
    const res = cur ? cur.clone(ctx) : ctx.obj({});
    for (const key of ['Font', 'XObject']) {
      const sub = dictOf(get(res, key));
      res.set(N(key), sub ? sub.clone(ctx) : ctx.obj({}));
    }
    this.doc.getPage(this.pageIndex).node.set(N('Resources'), res);
    this.ownRes = res;
    return res;
  }

  private sub(key: 'Font' | 'XObject'): PDFDict {
    return get(this.resources(), key) as PDFDict;
  }

  /** Name under which the page's own content can use font `raw`. */
  fontName(raw: PDFObject | undefined, preferred?: string): string {
    const fonts = this.sub('Font');
    if (preferred) {
      const have = fonts.get(N(preferred));
      if (have && (have === raw || (have instanceof PDFRef && raw instanceof PDFRef && have.tag === raw.tag))) return preferred;
    }
    for (const [k, v] of fonts.entries()) if (v === raw || (v instanceof PDFRef && raw instanceof PDFRef && v.tag === raw.tag)) return k.decodeText();
    const name = uniqueName(fonts, 'KgF');
    fonts.set(N(name), raw instanceof PDFRef ? raw : this.doc.context.register(raw as PDFDict));
    return name;
  }

  xobjectName(ref: PDFRef): string {
    const xo = this.sub('XObject');
    const name = uniqueName(xo, 'KgIm');
    xo.set(N(name), ref);
    return name;
  }

  /** Replaces one operator of a stream with new content-stream text (also used by find-replace). */
  edit(stream: number, op: Op, text: string) {
    const list = this.splices.get(stream) ?? [];
    if (list.some((s) => s.start === op.start)) return;
    list.push({ start: op.start, end: op.end, text });
    this.splices.set(stream, list);
  }

  private raw(stream: number, op: Op) {
    return decodeLatin1(this.scan.streams[stream].bytes.subarray(op.start, op.end));
  }

  /** Cuts a text-showing operator out, keeping the text position for what follows it. */
  removeText(t: TextShow) {
    const k = t.fs * (t.Tz / 100);
    const adv = t.adv ?? 0;
    const move = Math.abs(k) > 1e-9 && Math.abs(adv) > 1e-6 ? `[${num((-adv * 1000) / k)}] TJ` : '';
    let text = move;
    if (t.op.op === "'") text = `T* ${move}`;
    else if (t.op.op === '"') text = `${num(t.Tw)} Tw ${num(t.Tc)} Tc T* ${move}`;
    this.edit(t.stream, t.op, text);
  }

  /** Draws `t` again at the page level, shifted by `d` (page space), with its own font. */
  transplantText(t: TextShow, d: Pt) {
    const fname = this.fontName(t.fontRaw, t.depth === 0 ? t.fontRes : undefined);
    const strOf = (s: Str) => literal(s.bytes);
    let show = '';
    const a = t.op.args;
    if (t.op.op === 'TJ' && Array.isArray(a[0])) {
      show = `[${a[0].map((v) => (v instanceof Str ? strOf(v) : typeof v === 'number' ? num(v) : '')).join(' ')}] TJ`;
    } else {
      const s = (t.op.op === '"' ? a[2] : a[0]) as Str;
      show = `${strOf(s)} Tj`;
    }
    this.additions.push(
      `q 1 0 0 1 ${num(d[0])} ${num(d[1])} cm ${matStr(t.ctm)} cm ${colorOp(t.fill, null)} BT /${fname} ${num(t.fs)} Tf ${num(t.Tc)} Tc ${num(t.Tw)} Tw ${num(t.Tz)} Tz ${num(t.Ts)} Ts ${num(t.Tr)} Tr ${matStr(t.tm)} Tm ${show} ET Q`,
    );
  }

  /** Paints a filled polygon in page space. */
  cover(quad: Pt[], rgb: RGB) {
    const path = quad.map((p, i) => `${num(p[0])} ${num(p[1])} ${i ? 'l' : 'm'}`).join(' ');
    this.additions.push(`q ${rgb.map(num).join(' ')} rg ${path} h f Q`);
  }

  /** Draws one line of text whose baseline starts at `o` and runs along `u`. */
  drawLine(text: string, o: Pt, u: Pt, size: number, font: DrawFont, color: string) {
    if (!text) return;
    const n = normal(u);
    let fname: string;
    let enc: string;
    let extra = '';
    if (font.kind === 'noto') {
      const f = embedFace(this.doc, font.face);
      fname = this.fontName(f.ref);
      enc = (f.encodeText(text) as PDFHexString).toString();
    } else {
      fname = this.fontName(font.t.fontRaw, font.t.depth === 0 ? font.t.fontRes : undefined);
      enc = literal(winAnsiBytes(text)!);
      if (font.t.Tc) extra += `${num(font.t.Tc)} Tc `;
      if (font.t.Tz !== 100) extra += `${num(font.t.Tz)} Tz `;
    }
    this.additions.push(`q ${num(u[0])} ${num(u[1])} ${num(n[0])} ${num(n[1])} ${num(o[0])} ${num(o[1])} cm ${color} BT /${fname} ${num(size)} Tf ${extra}0 0 Td ${enc} Tj ET Q`);
  }

  imageAction(img: ImageDraw, action: ImageAction) {
    const raw = this.raw(img.stream, img.op);
    if (action.kind === 'delete') {
      this.edit(img.stream, img.op, '');
      return;
    }
    if (action.kind === 'transform') {
      const X = mul(mul(img.ctm, action.tp), inv(img.ctm));
      this.edit(img.stream, img.op, `q ${matStr(X)} cm ${raw} Q`);
      return;
    }
    // replace: the new picture fills the old one's place, keeping its own proportions
    const L = img.ctm;
    const wOld = Math.hypot(L[0], L[1]);
    const hOld = Math.hypot(L[2], L[3]);
    const r = action.width / action.height;
    let S: M = [1, 0, 0, 1, 0, 0];
    if (r > wOld / hOld) {
      const sy = wOld / r / hOld;
      S = [1, 0, 0, sy, 0, (1 - sy) / 2];
    } else {
      const sx = (hOld * r) / wOld;
      S = [sx, 0, 0, 1, (1 - sx) / 2, 0];
    }
    let name: string;
    if (img.stream === 0) name = this.xobjectName(action.ref);
    else {
      const map = this.formXObjects.get(img.stream) ?? new Map<string, PDFRef>();
      const res = this.scan.streams[img.stream].resources;
      const used = new Set([...(dictOf(get(res, 'XObject'))?.keys().map((k) => k.decodeText()) ?? []), ...map.keys()]);
      let i = 1;
      while (used.has(`KgIm${i}`)) i++;
      name = `KgIm${i}`;
      map.set(name, action.ref);
      this.formXObjects.set(img.stream, map);
    }
    this.edit(img.stream, img.op, `q ${matStr(S)} cm /${name} Do Q`);
  }

  add(ops: string) {
    this.additions.push(ops);
  }

  /** Writes everything back into the document. */
  commit() {
    const ctx = this.doc.context;
    const page = this.doc.getPage(this.pageIndex);
    // objects this commit replaces; deleted afterwards unless something else still uses them,
    // so the removed text does not linger in the file as an unused object
    const replaced: PDFRef[] = [];
    // forms first: each changed form becomes a new object used by this page only
    for (let si = 1; si < this.scan.streams.length; si++) {
      const edits = this.splices.get(si);
      const extra = this.formXObjects.get(si);
      if (!edits?.length && !extra?.size) continue;
      const s = this.scan.streams[si];
      if (s.depth !== 1 || !s.ref || !s.name) throw new Error('only drawings used directly by the page can be changed');
      const old = ctx.lookup(s.ref);
      const oldDict = dictOf(old)!;
      const bytes = edits?.length ? splice(s.bytes, edits) : s.bytes;
      const stream = ctx.flateStream(bytes);
      for (const [k, v] of oldDict.entries()) {
        const key = k.decodeText();
        if (key !== 'Filter' && key !== 'DecodeParms' && key !== 'Length') stream.dict.set(k, v);
      }
      if (extra?.size) {
        const base = dictOf(get(oldDict, 'Resources')) ?? s.resources;
        const res = base ? base.clone(ctx) : ctx.obj({});
        const xo = dictOf(get(res, 'XObject'));
        const xo2 = xo ? xo.clone(ctx) : ctx.obj({});
        for (const [name, ref] of extra) xo2.set(N(name), ref);
        res.set(N('XObject'), xo2);
        stream.dict.set(N('Resources'), res);
      }
      this.sub('XObject').set(N(s.name), ctx.register(stream));
      replaced.push(s.ref);
    }
    const pageEdits = this.splices.get(0);
    const tail = this.additions.length ? `${this.additions.join('\n')}\n` : '';
    if (pageEdits?.length) {
      const body = splice(this.scan.streams[0].bytes, pageEdits);
      const head = latin1('q\n');
      const mid = latin1('\nQ\n');
      const end = latin1(tail);
      const out = new Uint8Array(head.length + body.length + mid.length + end.length);
      out.set(head, 0);
      out.set(body, head.length);
      out.set(mid, head.length + body.length);
      out.set(end, head.length + body.length + mid.length);
      const c = page.node.get(N('Contents'));
      if (c instanceof PDFRef) replaced.push(c);
      const arr = c instanceof PDFRef ? ctx.lookup(c) : c;
      if (arr instanceof PDFArray) for (let i = 0; i < arr.size(); i++) {
        const r = arr.get(i);
        if (r instanceof PDFRef) replaced.push(r);
      }
      page.node.set(N('Contents'), ctx.register(ctx.flateStream(out)));
    } else if (tail) {
      const c = page.node.get(N('Contents'));
      const obj = c instanceof PDFRef ? ctx.lookup(c) : c;
      const list: PDFObject[] = [];
      if (obj instanceof PDFArray) for (let i = 0; i < obj.size(); i++) list.push(obj.get(i));
      else if (c) list.push(c);
      const q = ctx.register(ctx.stream('q\n'));
      const end = ctx.register(ctx.flateStream(latin1(`Q\n${tail}`)));
      page.node.set(N('Contents'), ctx.obj([q, ...list, end]));
    }
    if (replaced.length) dropUnused(this.doc, replaced);
  }
}

/** Deletes the given objects when nothing in the document refers to them any more. */
function dropUnused(doc: PDFDocument, refs: PDFRef[]) {
  const ctx = doc.context;
  const wanted = new Set(refs.map((r) => r.tag));
  const used = new Set<string>();
  const seen = new Set<PDFObject>();
  const walk = (o: PDFObject | undefined) => {
    if (!o || seen.has(o)) return;
    if (o instanceof PDFRef) {
      used.add(o.tag);
      return;
    }
    seen.add(o);
    if (o instanceof PDFDict) for (const [, v] of o.entries()) walk(v);
    else if (o instanceof PDFArray) for (let i = 0; i < o.size(); i++) walk(o.get(i));
    else if (o instanceof PDFStream) walk(o.dict);
  };
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (wanted.has(ref.tag)) continue; // an object referring to itself does not keep it
    walk(obj);
  }
  const t = ctx.trailerInfo;
  for (const o of [t.Root, t.Info, t.Encrypt, t.ID]) walk(o as PDFObject | undefined);
  for (const r of refs) if (!used.has(r.tag)) ctx.delete(r);
}

export type ImageAction =
  | { kind: 'delete' }
  | { kind: 'transform'; tp: M }
  | { kind: 'replace'; ref: PDFRef; width: number; height: number };

export type DrawFont = { kind: 'noto'; face: FaceId } | { kind: 'orig'; t: TextShow };

const hexToRgb = (rgb: RGB) => `${rgb.map(num).join(' ')} rg`;

function lineWidth(text: string, size: number, font: DrawFont): number {
  if (font.kind === 'noto') return measureFace(font.face, text, size);
  const f = font.t.font!;
  const b = winAnsiBytes(text) ?? new Uint8Array();
  let w = 0;
  for (const c of b) w += ((f.width(c) ?? 500) / 1000) * size + font.t.Tc;
  return w * (font.t.Tz / 100);
}

/* ---------- the operations ---------- */

export interface NewText {
  pageIndex: number;
  lines: string[];
  /** top-left corner of the text box, in page space */
  at: Pt;
  /** page-space unit vectors of the screen's right and down */
  u: Pt;
  v: Pt;
  style: TextStyle;
}

export function addText(doc: PDFDocument, t: NewText): EditResult {
  const pe = new PageEdit(doc, t.pageIndex);
  const face = faceOf(t.style.bold, t.style.italic);
  const m = faceMetrics();
  const size = t.style.size;
  const widths = t.lines.map((l) => measureFace(face, l, size));
  const W = Math.max(0, ...widths);
  const color = hexToRgb(t.style.color ?? [0, 0, 0]);
  t.lines.forEach((line, i) => {
    const dx = t.style.align === 'center' ? (W - widths[i]) / 2 : t.style.align === 'right' ? W - widths[i] : 0;
    const down = m.asc * size + i * m.lh * size;
    const o: Pt = [t.at[0] + t.u[0] * dx + t.v[0] * down, t.at[1] + t.u[1] * dx + t.v[1] * down];
    // text runs along the screen's right; its "up" is the screen's up
    drawUpright(pe, line, o, t.u, t.v, size, face, color);
  });
  pe.commit();
  return { exact: true };
}

function drawUpright(pe: PageEdit, text: string, o: Pt, u: Pt, v: Pt, size: number, face: FaceId, color: string) {
  if (!text) return;
  const f = embedFace(pe.doc, face);
  const fname = pe.fontName(f.ref);
  const enc = (f.encodeText(text) as PDFHexString).toString();
  pe.add(`q ${num(u[0])} ${num(u[1])} ${num(-v[0])} ${num(-v[1])} ${num(o[0])} ${num(o[1])} cm ${color} BT /${fname} ${num(size)} Tf 0 0 Td ${enc} Tj ET Q`);
}

export interface BlockEdit {
  pageIndex: number;
  block: Block;
  /** new text, one entry per line; empty = delete */
  lines: string[];
  style: TextStyle;
  /** page-space shift (moving) */
  shift?: Pt;
  /** colour behind the block, for covering when exact removal is not possible */
  bg: RGB;
  /** the user changed nothing but the position: keep the original glyphs when possible */
  moveOnly?: boolean;
}

/** Which font new text in this block will use, decided the same way the edit will. */
export function chooseFont(v: Verdict, text: string, style: TextStyle): { font: DrawFont; substitutedFor?: string } {
  const first = v.ops[0];
  const f = first?.font ?? null;
  const same = v.ops.every((t) => t.font === f && t.fs === first.fs);
  const styleMatches = !!f && f.bold === style.bold && f.italic === style.italic;
  if (first && same && reusable(f) && styleMatches && winAnsiBytes(text.replace(/\n/g, '')) && first.Tr === 0) {
    return { font: { kind: 'orig', t: first } };
  }
  // text that was already set in Noto Sans (added here earlier) is not a substitution
  const isNoto = !!f && /^NotoSans/i.test(f.baseFont);
  return { font: { kind: 'noto', face: faceOf(style.bold, style.italic) }, substitutedFor: f && !isNoto ? f.baseFont || 'the original font' : undefined };
}

export function editBlock(doc: PDFDocument, e: BlockEdit): EditResult {
  const pe = new PageEdit(doc, e.pageIndex);
  const v = matchBlock(e.block, pe.scan);
  const b = e.block;
  const shift = e.shift ?? [0, 0];
  const deleting = !e.lines.some((l) => l.trim());

  if (v.exact) for (const t of v.ops) pe.removeText(t);
  else {
    const pad = Math.max(0.6, 0.06 * b.size);
    const u = b.dir;
    const n = normal(u);
    const q = b.quad;
    const grow = (p: Pt, su: number, sn: number): Pt => [p[0] + (u[0] * su + n[0] * sn) * pad, p[1] + (u[1] * su + n[1] * sn) * pad];
    pe.cover([grow(q[0], -1, -1), grow(q[1], 1, -1), grow(q[2], 1, 1), grow(q[3], -1, 1)], e.bg);
  }
  if (deleting) {
    pe.commit();
    return { exact: v.exact, why: v.why };
  }

  // moving an exactly located block keeps its own glyphs
  if (e.moveOnly && v.exact) {
    for (const t of v.ops) pe.transplantText(t, shift);
    pe.commit();
    return { exact: true };
  }

  const text = e.lines.join('\n');
  const { font, substitutedFor } = chooseFont(v, text, e.style);
  const first = v.ops[0];
  const color = e.style.color ? hexToRgb(e.style.color) : colorOp(first?.fill ?? null, null);
  const size = e.style.size;
  const k = size / b.size;
  const u = b.dir;
  const n = normal(u);
  const lines = b.lines;
  const gap = (b.gap || 1.2 * b.size) * k;
  const left = Math.min(...lines.map((l) => l.a0));
  const right = Math.max(...lines.map((l) => l.a1));
  const b0 = lines[0].b;
  e.lines.forEach((line, i) => {
    const w = lineWidth(line, size, font);
    const bi = i < lines.length && k === 1 ? lines[i].b : b0 - i * gap;
    let a: number;
    if (e.style.align === 'center') a = (left + right) / 2 - w / 2;
    else if (e.style.align === 'right') a = right - w;
    // left: keep each line's own start (indents) when the block was left-aligned already
    else a = b.align === 'left' && i < lines.length ? lines[i].a0 : left;
    const o: Pt = [u[0] * a + n[0] * bi + shift[0], u[1] * a + n[1] * bi + shift[1]];
    pe.drawLine(line, o, u, size, font, color);
  });
  pe.commit();
  return { exact: v.exact, why: v.why, substitutedFor };
}

export interface ImageEdit {
  pageIndex: number;
  index: number;
  corners: Pt[];
  action: { kind: 'delete' } | { kind: 'transform'; tp: M } | { kind: 'replace'; bytes: Uint8Array; png: boolean };
}

export async function editImage(doc: PDFDocument, e: ImageEdit) {
  const pe = new PageEdit(doc, e.pageIndex);
  const img = pe.scan.images[e.index];
  if (!img || img.corners.some((c, i) => Math.hypot(c[0] - e.corners[i][0], c[1] - e.corners[i][1]) > 0.5)) {
    throw new Error('The image could not be found again on the page.');
  }
  if (!img.removable) throw new Error(`This image cannot be changed: ${img.why}.`);
  if (e.action.kind === 'replace') {
    const emb = e.action.png ? await doc.embedPng(e.action.bytes) : await doc.embedJpg(e.action.bytes);
    pe.imageAction(img, { kind: 'replace', ref: emb.ref, width: emb.width, height: emb.height });
  } else pe.imageAction(img, e.action);
  pe.commit();
}

export async function addImage(doc: PDFDocument, pageIndex: number, bytes: Uint8Array, png: boolean, matrix: M) {
  const pe = new PageEdit(doc, pageIndex);
  const emb = png ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  const name = pe.xobjectName(emb.ref);
  pe.add(`q ${matStr(matrix)} cm /${name} Do Q`);
  pe.commit();
}

export type LinkTarget = { url: string } | { page: number };

export function addLink(doc: PDFDocument, pageIndex: number, rect: [number, number, number, number], target: LinkTarget) {
  const ctx = doc.context;
  const page = doc.getPage(pageIndex);
  const dict = ctx.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: rect.map((v) => PDFNumber.of(Math.round(v * 100) / 100)),
    Border: [0, 0, 0],
    F: 4,
  }) as PDFDict;
  if ('url' in target) {
    dict.set(N('A'), ctx.obj({ Type: 'Action', S: 'URI', URI: PDFString.of(target.url) }));
  } else {
    const dest = doc.getPage(target.page).ref;
    dict.set(N('Dest'), ctx.obj([dest, PDFName.of('XYZ'), PDFNull, PDFNull, PDFNull]));
  }
  const ref = ctx.register(dict);
  const annots = page.node.get(N('Annots'));
  const arr = annots instanceof PDFRef ? ctx.lookup(annots) : annots;
  if (arr instanceof PDFArray) arr.push(ref);
  else page.node.set(N('Annots'), ctx.obj([ref]));
}

