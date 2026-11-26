// Walks a page's content streams (and the form XObjects they draw) the way a reader
// does, tracking the graphics and text state, so that every text-showing operator and
// every image gets a position in page space and an address in its stream.
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFDocument,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { Encodings, Font as StdFont } from '@cantoo/pdf-lib/standard-fonts';
import { apply, IDENTITY, mul, Name, parseContent, Str, type M, type Op, type Val } from './content';

/* ---------- small pdf-lib helpers ---------- */

export const N = (s: string) => PDFName.of(s);

export function get(d: PDFDict | undefined, key: string): PDFObject | undefined {
  if (!d) return undefined;
  const v = d.get(N(key));
  return v instanceof PDFRef ? d.context.lookup(v) : v;
}
export const dictOf = (o: PDFObject | undefined) => (o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined);
export const nameOf = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : undefined);
export const numOf = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined);

/** Decoded bytes of a stream object (all standard filters for content). */
export function streamBytes(s: PDFObject | undefined): Uint8Array | null {
  if (s instanceof PDFRawStream) {
    try {
      return decodePDFRawStream(s).decode();
    } catch {
      return null;
    }
  }
  const any = s as unknown as { getUnencodedContents?: () => Uint8Array } | undefined;
  return any?.getUnencodedContents?.() ?? null;
}

/* ---------- fonts ---------- */

export interface FontInfo {
  /** the font dictionary */
  dict: PDFDict;
  ref: PDFRef | null;
  baseFont: string;
  subset: boolean;
  kind: 'simple' | 'cid' | 'type3' | 'unknown';
  twoByte: boolean;
  vertical: boolean;
  /** advance width of a character code in 1/1000 em, or null when unknown */
  width: (code: number) => number | null;
  /** every code has a known width */
  widthsKnown: boolean;
  /** simple font with /WinAnsiEncoding and no Differences */
  winAnsi: boolean;
  embedded: boolean;
  /** standard-14 name, when it is one */
  std14: string | null;
  bold: boolean;
  italic: boolean;
  /** why text in this font cannot be located exactly */
  problem?: string;
}

const STD14 = new Set([
  'Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique',
  'Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique',
  'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic', 'Symbol', 'ZapfDingbats',
]);
const ALIAS: Record<string, string> = {
  Arial: 'Helvetica', ArialMT: 'Helvetica', 'Arial,Bold': 'Helvetica-Bold', 'Arial-BoldMT': 'Helvetica-Bold',
  'Arial,Italic': 'Helvetica-Oblique', 'Arial-ItalicMT': 'Helvetica-Oblique', 'Arial,BoldItalic': 'Helvetica-BoldOblique',
  'Arial-BoldItalicMT': 'Helvetica-BoldOblique', TimesNewRoman: 'Times-Roman', TimesNewRomanPSMT: 'Times-Roman',
  'TimesNewRoman,Bold': 'Times-Bold', 'TimesNewRomanPS-BoldMT': 'Times-Bold', 'TimesNewRoman,Italic': 'Times-Italic',
  'TimesNewRomanPS-ItalicMT': 'Times-Italic', CourierNew: 'Courier', CourierNewPSMT: 'Courier',
};

let winAnsiNames: string[] | null = null;
/** glyph name of each WinAnsi code */
function winAnsiTable(): string[] {
  if (winAnsiNames) return winAnsiNames;
  const t: string[] = [];
  for (const cp of Encodings.WinAnsi.supportedCodePoints) {
    const { code, name } = Encodings.WinAnsi.encodeUnicodeCodePoint(cp);
    t[code] ??= name;
  }
  winAnsiNames = t;
  return t;
}
function standardTable(): string[] {
  // StandardEncoding agrees with WinAnsi on printable ASCII except two quotes
  const w = winAnsiTable();
  const t: string[] = [];
  for (let c = 32; c < 127; c++) t[c] = w[c];
  t[39] = 'quoteright';
  t[96] = 'quoteleft';
  return t;
}

/** WinAnsi byte for a character, or null when it has none. */
export function winAnsiCode(ch: string): number | null {
  const cp = ch.codePointAt(0)!;
  if (!Encodings.WinAnsi.canEncodeUnicodeCodePoint(cp)) return null;
  return Encodings.WinAnsi.encodeUnicodeCodePoint(cp).code;
}

const stdFonts = new Map<string, StdFont>();
const stdFont = (name: string) => {
  let f = stdFonts.get(name);
  if (!f) {
    f = StdFont.load(name as never);
    stdFonts.set(name, f);
  }
  return f;
};

const fontCache = new WeakMap<PDFDict, FontInfo>();

export function fontInfo(raw: PDFObject | undefined, doc: PDFDocument): FontInfo | null {
  const ref = raw instanceof PDFRef ? raw : null;
  const dict = dictOf(ref ? doc.context.lookup(ref) : raw);
  if (!dict) return null;
  const known = fontCache.get(dict);
  if (known) return known;

  const subtype = nameOf(get(dict, 'Subtype')) ?? '';
  const fullName = nameOf(get(dict, 'BaseFont')) ?? '';
  const subset = /^[A-Z]{6}\+/.test(fullName);
  const baseFont = fullName.replace(/^[A-Z]{6}\+/, '');
  let desc = dictOf(get(dict, 'FontDescriptor'));
  const enc = get(dict, 'Encoding');
  const lower = baseFont.toLowerCase();
  let kind: FontInfo['kind'] = 'unknown';
  let twoByte = false;
  let vertical = false;
  let width: FontInfo['width'] = () => null;
  let widthsKnown = false;
  let problem: string | undefined;
  let winAnsi = false;

  if (subtype === 'Type0') {
    kind = 'cid';
    const encName = nameOf(enc);
    const desc0 = dictOf((get(dict, 'DescendantFonts') as PDFArray | undefined)?.lookup?.(0));
    desc = dictOf(get(desc0, 'FontDescriptor')) ?? desc;
    if (encName === 'Identity-H' || encName === 'Identity-V') {
      twoByte = true;
      vertical = encName === 'Identity-V';
      const dw = numOf(get(desc0, 'DW')) ?? 1000;
      const map = new Map<number, number>();
      const w = get(desc0, 'W');
      if (w instanceof PDFArray) {
        let i = 0;
        while (i < w.size()) {
          const first = numOf(w.lookup(i));
          const next = w.lookup(i + 1);
          if (first === undefined) break;
          if (next instanceof PDFArray) {
            for (let k = 0; k < next.size(); k++) map.set(first + k, numOf(next.lookup(k)) ?? dw);
            i += 2;
          } else {
            const last = numOf(next) ?? first;
            const v = numOf(w.lookup(i + 2)) ?? dw;
            for (let c = first; c <= last && c - first < 65536; c++) map.set(c, v);
            i += 3;
          }
        }
      }
      width = (code) => map.get(code) ?? dw;
      widthsKnown = true;
      if (vertical) problem = 'the text is written vertically';
    } else {
      problem = 'the font uses a character encoding Kagiz cannot follow';
    }
  } else if (subtype === 'Type3') {
    kind = 'type3';
    problem = 'the text uses a Type 3 (drawn) font';
  } else if (subtype === 'Type1' || subtype === 'TrueType' || subtype === 'MMType1') {
    kind = 'simple';
    const first = numOf(get(dict, 'FirstChar')) ?? 0;
    const widths = get(dict, 'Widths');
    const missing = numOf(get(desc, 'MissingWidth')) ?? 0;
    const encName = nameOf(enc);
    const encDict = dictOf(enc);
    const diffs = get(encDict, 'Differences');
    winAnsi = encName === 'WinAnsiEncoding' || (!!encDict && nameOf(get(encDict, 'BaseEncoding')) === 'WinAnsiEncoding' && !(diffs instanceof PDFArray && diffs.size()));
    if (widths instanceof PDFArray) {
      const arr: number[] = [];
      for (let i = 0; i < widths.size(); i++) arr.push(numOf(widths.lookup(i)) ?? missing);
      width = (code) => arr[code - first] ?? missing;
      widthsKnown = true;
    } else {
      const std = STD14.has(baseFont) ? baseFont : ALIAS[baseFont];
      if (std) {
        const afm = stdFont(std);
        const names: string[] = [];
        const base = encName === 'WinAnsiEncoding' || nameOf(get(encDict, 'BaseEncoding')) === 'WinAnsiEncoding' ? winAnsiTable() : std === 'Symbol' || std === 'ZapfDingbats' ? [] : standardTable();
        base.forEach((n, c) => (names[c] = n));
        if (diffs instanceof PDFArray) {
          let code = 0;
          for (let i = 0; i < diffs.size(); i++) {
            const v = diffs.lookup(i);
            if (v instanceof PDFNumber) code = v.asNumber();
            else if (v instanceof PDFName) names[code++] = v.decodeText();
          }
        }
        width = (code) => {
          const n = names[code];
          if (!n) return null;
          const w = afm.getWidthOfGlyph(n);
          return typeof w === 'number' ? w : null;
        };
        widthsKnown = std !== 'Symbol' && std !== 'ZapfDingbats';
        if (!widthsKnown) problem = 'the font has no character widths';
      } else {
        problem = 'the font has no character widths';
      }
    }
  } else {
    problem = 'the font type is not supported';
  }

  const embedded = !!(get(desc, 'FontFile') || get(desc, 'FontFile2') || get(desc, 'FontFile3'));
  const flags = numOf(get(desc, 'Flags')) ?? 0;
  const weight = numOf(get(desc, 'FontWeight')) ?? 400;
  const info: FontInfo = {
    dict,
    ref,
    baseFont,
    subset,
    kind,
    twoByte,
    vertical,
    width,
    widthsKnown,
    winAnsi,
    embedded,
    std14: !embedded && kind === 'simple' ? (STD14.has(baseFont) ? baseFont : ALIAS[baseFont] ?? null) : null,
    bold: /bold|black|heavy|semibold|demi/.test(lower) || weight >= 600,
    italic: /italic|oblique/.test(lower) || (flags & 64) !== 0,
    problem,
  };
  fontCache.set(dict, info);
  return info;
}

/* ---------- scanning ---------- */

export interface Color {
  space: 'gray' | 'rgb' | 'cmyk' | 'other';
  c: number[];
}

export interface StreamInfo {
  kind: 'page' | 'form';
  bytes: Uint8Array;
  ops: Op[];
  /** for forms: the form XObject and the name the page uses for it */
  ref?: PDFRef;
  name?: string;
  depth: number;
  /** how many times the page draws this form */
  uses: number;
  resources: PDFDict | undefined;
}

export interface TextShow {
  stream: number;
  op: Op;
  depth: number;
  /** page space position of the first glyph and just after the last one */
  start: [number, number];
  end: [number, number];
  dir: [number, number];
  size: number;
  glyphs: number;
  font: FontInfo | null;
  fontRes: string;
  fontRaw: PDFObject | undefined;
  fs: number;
  Tc: number;
  Tw: number;
  Tz: number;
  TL: number;
  Ts: number;
  Tr: number;
  ctm: M;
  /** text matrix when the glyphs start (after the line move of ' and ") */
  tm: M;
  fill: Color;
  /** total horizontal move of the text position, in unscaled text space; null when unknown */
  adv: number | null;
  removable: boolean;
  why?: string;
}

export interface ImageDraw {
  stream: number;
  op: Op;
  depth: number;
  ctm: M;
  corners: [number, number][];
  inline: boolean;
  name?: string;
  ref?: PDFRef;
  removable: boolean;
  why?: string;
}

export interface PageScan {
  streams: StreamInfo[];
  texts: TextShow[];
  images: ImageDraw[];
}

interface GState {
  ctm: M;
  fill: Color;
  Tc: number;
  Tw: number;
  Tz: number;
  TL: number;
  Ts: number;
  Tr: number;
  font: FontInfo | null;
  fontRes: string;
  fontRaw: PDFObject | undefined;
  fs: number;
}

const numArg = (v: Val | undefined) => (typeof v === 'number' ? v : 0);

function colorSpace(name: string, res: PDFDict | undefined): Color['space'] {
  if (name === 'DeviceGray' || name === 'G' || name === 'CalGray') return 'gray';
  if (name === 'DeviceRGB' || name === 'RGB' || name === 'CalRGB') return 'rgb';
  if (name === 'DeviceCMYK' || name === 'CMYK') return 'cmyk';
  const cs = get(dictOf(get(res, 'ColorSpace')), name);
  if (cs instanceof PDFArray) {
    const fam = nameOf(cs.lookup(0));
    if (fam === 'ICCBased') {
      const n = numOf(get(dictOf(cs.lookup(1)), 'N'));
      return n === 1 ? 'gray' : n === 3 ? 'rgb' : n === 4 ? 'cmyk' : 'other';
    }
    if (fam === 'CalRGB') return 'rgb';
    if (fam === 'CalGray') return 'gray';
  } else if (cs instanceof PDFName) return colorSpace(cs.decodeText(), undefined);
  return 'other';
}

const defaultColor = (space: Color['space']): Color => ({
  space,
  c: space === 'gray' ? [0] : space === 'rgb' ? [0, 0, 0] : space === 'cmyk' ? [0, 0, 0, 1] : [],
});

export function pageContentBytes(doc: PDFDocument, pageIndex: number): Uint8Array {
  const node = doc.getPage(pageIndex).node;
  const c = node.get(N('Contents'));
  const obj = c instanceof PDFRef ? doc.context.lookup(c) : c;
  const parts: Uint8Array[] = [];
  if (obj instanceof PDFArray) {
    for (let i = 0; i < obj.size(); i++) {
      const b = streamBytes(obj.lookup(i));
      if (b) parts.push(b);
    }
  } else {
    const b = streamBytes(obj);
    if (b) parts.push(b);
  }
  const len = parts.reduce((n, p) => n + p.length + 1, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
    out[o++] = 10;
  }
  return out;
}

export const pageResources = (doc: PDFDocument, pageIndex: number) =>
  dictOf(
    (() => {
      const r = doc.getPage(pageIndex).node.getInheritableAttribute(N('Resources'));
      return r instanceof PDFRef ? doc.context.lookup(r) : r;
    })(),
  );

/** Interprets page `pageIndex` of `doc`. */
export function scanPage(doc: PDFDocument, pageIndex: number): PageScan {
  const streams: StreamInfo[] = [];
  const texts: TextShow[] = [];
  const images: ImageDraw[] = [];
  const pageRes = pageResources(doc, pageIndex);
  const pageBytes = pageContentBytes(doc, pageIndex);
  const pageOps = parseContent(pageBytes);
  streams.push({ kind: 'page', bytes: pageBytes, ops: pageOps, depth: 0, uses: 1, resources: pageRes });

  // how often each form is drawn directly by the page
  const uses = new Map<string, number>();
  const xobjs = dictOf(get(pageRes, 'XObject'));
  for (const op of pageOps) {
    if (op.op !== 'Do' || !(op.args[0] instanceof Name)) continue;
    const r = xobjs?.get(N(op.args[0].n));
    const key = r instanceof PDFRef ? r.tag : `name:${op.args[0].n}`;
    uses.set(key, (uses.get(key) ?? 0) + 1);
  }

  const run = (si: number, init: GState, visiting: Set<string>) => {
    const { ops, resources: res, depth } = streams[si];
    const fonts = dictOf(get(res, 'Font'));
    const xo = dictOf(get(res, 'XObject'));
    const stack: GState[] = [];
    let g: GState = { ...init };
    let tm: M = IDENTITY;
    let tlm: M = IDENTITY;
    let tmSure = true;

    const pos = (m: M): [number, number] => apply(mul(m, g.ctm), 0, g.Ts);
    const lineMove = (tx: number, ty: number) => {
      tlm = mul([1, 0, 0, 1, tx, ty], tlm);
      tm = tlm;
      tmSure = true;
    };

    const show = (op: Op, parts: (Str | number)[]) => {
      const f = g.font;
      const th = g.Tz / 100;
      const startTm = tm;
      let start: [number, number] | null = null;
      let end: [number, number] = pos(tm);
      let adv = 0;
      let glyphs = 0;
      let known = !!f && f.widthsKnown && f.kind !== 'type3';
      const sureAtStart = tmSure;
      for (const p of parts) {
        if (typeof p === 'number') {
          const tx = (-p / 1000) * g.fs * th;
          adv += tx;
          tm = mul([1, 0, 0, 1, tx, 0], tm);
          continue;
        }
        const b = p.bytes;
        const step = f?.twoByte ? 2 : 1;
        for (let i = 0; i + step <= b.length; i += step) {
          const code = step === 2 ? (b[i] << 8) | b[i + 1] : b[i];
          let w = f ? f.width(code) : null;
          if (w === null) {
            known = false;
            w = 500;
          }
          if (!start) start = pos(tm);
          const tx = ((w / 1000) * g.fs + g.Tc + (step === 1 && code === 32 ? g.Tw : 0)) * th;
          adv += tx;
          tm = mul([1, 0, 0, 1, tx, 0], tm);
          end = pos(tm);
          glyphs++;
        }
      }
      if (!known) tmSure = false;
      const L = mul(startTm, g.ctm);
      const len = Math.hypot(L[0], L[1]) || 1;
      let why: string | undefined;
      if (!f) why = 'its font could not be found';
      else if (f.problem) why = f.problem;
      else if (!known || !sureAtStart) why = 'its position could not be worked out exactly';
      else if (depth >= 2) why = 'it is inside a nested drawing';
      else if (depth === 1 && streams[si].uses > 1) why = 'it is part of a drawing that is used more than once on this page';
      texts.push({
        stream: si,
        op,
        depth,
        start: start ?? pos(startTm),
        end,
        dir: [L[0] / len, L[1] / len],
        size: Math.abs(g.fs) * Math.hypot(L[2], L[3]),
        glyphs,
        font: f,
        fontRes: g.fontRes,
        fontRaw: g.fontRaw,
        fs: g.fs,
        Tc: g.Tc,
        Tw: g.Tw,
        Tz: g.Tz,
        TL: g.TL,
        Ts: g.Ts,
        Tr: g.Tr,
        ctm: g.ctm,
        tm: startTm,
        fill: g.fill,
        adv: known ? adv : null,
        removable: !why,
        why,
      });
    };

    for (const op of ops) {
      const a = op.args;
      switch (op.op) {
        case 'q':
          stack.push({ ...g });
          break;
        case 'Q':
          if (stack.length) g = stack.pop()!;
          break;
        case 'cm':
          if (a.length >= 6) g.ctm = mul(a.slice(0, 6).map(numArg) as M, g.ctm);
          break;
        case 'g':
          g.fill = { space: 'gray', c: [numArg(a[0])] };
          break;
        case 'rg':
          g.fill = { space: 'rgb', c: a.slice(0, 3).map(numArg) };
          break;
        case 'k':
          g.fill = { space: 'cmyk', c: a.slice(0, 4).map(numArg) };
          break;
        case 'cs':
          g.fill = defaultColor(a[0] instanceof Name ? colorSpace(a[0].n, res) : 'other');
          break;
        case 'sc':
        case 'scn': {
          const nums = a.filter((v): v is number => typeof v === 'number');
          const want = g.fill.space === 'gray' ? 1 : g.fill.space === 'rgb' ? 3 : g.fill.space === 'cmyk' ? 4 : -1;
          g.fill = nums.length === want && a.length === want ? { space: g.fill.space, c: nums } : { space: 'other', c: [] };
          break;
        }
        case 'BT':
          tm = tlm = IDENTITY;
          tmSure = true;
          break;
        case 'ET':
          break;
        case 'Tc':
          g.Tc = numArg(a[0]);
          break;
        case 'Tw':
          g.Tw = numArg(a[0]);
          break;
        case 'Tz':
          g.Tz = numArg(a[0]);
          break;
        case 'TL':
          g.TL = numArg(a[0]);
          break;
        case 'Ts':
          g.Ts = numArg(a[0]);
          break;
        case 'Tr':
          g.Tr = numArg(a[0]);
          break;
        case 'Tf': {
          const nm = a[0] instanceof Name ? a[0].n : '';
          g.fontRes = nm;
          g.fontRaw = fonts?.get(N(nm));
          g.font = fontInfo(g.fontRaw, doc);
          g.fs = numArg(a[1]);
          break;
        }
        case 'Td':
          lineMove(numArg(a[0]), numArg(a[1]));
          break;
        case 'TD':
          g.TL = -numArg(a[1]);
          lineMove(numArg(a[0]), numArg(a[1]));
          break;
        case 'Tm':
          tm = tlm = a.slice(0, 6).map(numArg) as M;
          tmSure = true;
          break;
        case 'T*':
          lineMove(0, -g.TL);
          break;
        case 'Tj':
          if (a[0] instanceof Str) show(op, [a[0]]);
          break;
        case "'":
          lineMove(0, -g.TL);
          if (a[0] instanceof Str) show(op, [a[0]]);
          break;
        case '"':
          g.Tw = numArg(a[0]);
          g.Tc = numArg(a[1]);
          lineMove(0, -g.TL);
          if (a[2] instanceof Str) show(op, [a[2]]);
          break;
        case 'TJ':
          if (Array.isArray(a[0])) show(op, a[0].filter((v): v is Str | number => v instanceof Str || typeof v === 'number'));
          break;
        case 'BI': {
          const ctm = g.ctm;
          images.push({
            stream: si,
            op,
            depth,
            ctm,
            corners: [apply(ctm, 0, 0), apply(ctm, 1, 0), apply(ctm, 1, 1), apply(ctm, 0, 1)],
            inline: true,
            removable: depth === 0 || (depth === 1 && streams[si].uses === 1),
            why: depth === 0 || (depth === 1 && streams[si].uses === 1) ? undefined : 'it is part of a shared drawing',
          });
          break;
        }
        case 'Do': {
          if (!(a[0] instanceof Name)) break;
          const name = a[0].n;
          const raw = xo?.get(N(name));
          const ref = raw instanceof PDFRef ? raw : undefined;
          const obj = ref ? doc.context.lookup(ref) : raw;
          if (!(obj instanceof PDFStream)) break;
          const sub = nameOf(get(obj.dict, 'Subtype'));
          if (sub === 'Image') {
            const ctm = g.ctm;
            const ok = depth === 0 || (depth === 1 && streams[si].uses === 1);
            images.push({
              stream: si,
              op,
              depth,
              ctm,
              corners: [apply(ctm, 0, 0), apply(ctm, 1, 0), apply(ctm, 1, 1), apply(ctm, 0, 1)],
              inline: false,
              name,
              ref,
              removable: ok,
              why: ok ? undefined : 'it is part of a shared drawing',
            });
          } else if (sub === 'Form') {
            const key = ref?.tag ?? `${si}:${name}`;
            if (visiting.has(key) || depth >= 4) break;
            const bytes = streamBytes(obj);
            if (!bytes) break;
            const fm = get(obj.dict, 'Matrix');
            let matrix: M = IDENTITY;
            if (fm instanceof PDFArray && fm.size() === 6) matrix = Array.from({ length: 6 }, (_, i) => numOf(fm.lookup(i)) ?? 0) as M;
            const fres = dictOf(get(obj.dict, 'Resources')) ?? res;
            streams.push({
              kind: 'form',
              bytes,
              ops: parseContent(bytes),
              ref,
              name,
              depth: depth + 1,
              uses: depth === 0 ? (uses.get(ref?.tag ?? `name:${name}`) ?? 1) : 2,
              resources: fres,
            });
            const child = streams.length - 1;
            visiting.add(key);
            run(child, { ...g, ctm: mul(matrix, g.ctm) }, visiting);
            visiting.delete(key);
          }
          break;
        }
        default:
          break;
      }
    }
  };

  run(
    0,
    { ctm: IDENTITY, fill: defaultColor('gray'), Tc: 0, Tw: 0, Tz: 100, TL: 0, Ts: 0, Tr: 0, font: null, fontRes: '', fontRaw: undefined, fs: 0 },
    new Set(),
  );
  return { streams, texts, images };
}
