// Find and replace on the real page content. Built on the Edit text engine
// (edit-content/): its interpreter gives every text-showing operator with its exact
// position and state, PageEdit cuts operators out and appends new drawing.
//
// Work happens per glyph, not per paragraph: the operators that draw a match are cut
// out and drawn again without the matched glyphs (the gap is kept with TJ offsets, so
// every other glyph lands exactly where it was), and the replacement is drawn at the
// matched text's baseline with the original font when that font can draw it, Noto Sans
// otherwise. A longer replacement pushes the rest of its line to the right; when that
// would run off the page or into the next column, the match is left alone and reported.
import { PDFArray, PDFHexString, type PDFDocument } from '@cantoo/pdf-lib';
import { Encodings } from '@cantoo/pdf-lib/standard-fonts';
import { apply, literal, matStr, mul, num, Str, type M, type Op } from '../edit-content/content';
import { normal, dot, type Pt } from '../edit-content/blocks';
import { embedFace, faceOf, measureFace, missingChars, type FaceId } from '../edit-content/faces';
import { dictOf, get, nameOf, scanPage, streamBytes, winAnsiCode, type Color, type FontInfo, type PageScan, type TextShow } from '../edit-content/interp';
import { PageEdit, reusable } from '../edit-content/write';

export interface FindOptions {
  find: string;
  matchCase: boolean;
  wholeWords: boolean;
}

/* ---------- decoding character codes to text ---------- */

type Decoder = (code: number) => string | null;

let nameTable: Map<string, string> | null = null;
let winAnsiByCode: string[] | null = null;

function glyphNames(): Map<string, string> {
  if (nameTable) return nameTable;
  const t = new Map<string, string>();
  for (const enc of [Encodings.WinAnsi, Encodings.Symbol]) {
    for (const cp of enc.supportedCodePoints) {
      const { name } = enc.encodeUnicodeCodePoint(cp);
      if (!t.has(name)) t.set(name, String.fromCodePoint(cp));
    }
  }
  for (const [n, s] of [['ff', 'ff'], ['fi', 'fi'], ['fl', 'fl'], ['ffi', 'ffi'], ['ffl', 'ffl'], ['space', ' '], ['nbspace', ' '], ['hyphen', '-']] as const) t.set(n, s);
  nameTable = t;
  return t;
}

function winAnsiCodes(): string[] {
  if (winAnsiByCode) return winAnsiByCode;
  const t: string[] = [];
  for (const cp of Encodings.WinAnsi.supportedCodePoints) {
    const { code } = Encodings.WinAnsi.encodeUnicodeCodePoint(cp);
    t[code] ??= String.fromCodePoint(cp);
  }
  winAnsiByCode = t;
  return t;
}

function nameToText(name: string): string | null {
  const known = glyphNames().get(name);
  if (known) return known;
  let m = /^uni([0-9A-F]{4,})$/i.exec(name);
  if (m && m[1].length % 4 === 0) {
    let s = '';
    for (let i = 0; i < m[1].length; i += 4) s += String.fromCharCode(parseInt(m[1].slice(i, i + 4), 16));
    return s;
  }
  m = /^u([0-9A-F]{4,6})$/i.exec(name);
  if (m) return String.fromCodePoint(parseInt(m[1], 16));
  const base = name.split('.')[0];
  if (base !== name) return nameToText(base);
  if (name.length === 1) return name;
  return null;
}

const utf16 = (hex: string) => {
  let s = '';
  for (let i = 0; i + 4 <= hex.length; i += 4) s += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  if (hex.length % 4 === 2) s += String.fromCharCode(parseInt(hex.slice(-2), 16));
  return s;
};

/** Reads the bfchar / bfrange entries of a ToUnicode CMap. */
function parseToUnicode(text: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(parseInt(m[1], 16), utf16(m[2]));
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1], 16);
      const hi = Math.min(parseInt(m[2], 16), lo + 65535);
      if (m[3].startsWith('[')) {
        const list = [...m[3].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => utf16(x[1]));
        for (let c = lo; c <= hi && c - lo < list.length; c++) map.set(c, list[c - lo]);
      } else {
        const dst = utf16(m[3].slice(1, -1));
        if (!dst) continue;
        const head = dst.slice(0, -1);
        const last = dst.charCodeAt(dst.length - 1);
        for (let c = lo; c <= hi; c++) map.set(c, head + String.fromCharCode(last + (c - lo)));
      }
    }
  }
  return map;
}

const decoders = new WeakMap<object, Decoder | null>();

/** How to turn the font's character codes into text, or null when there is no way. */
export function decoderOf(f: FontInfo | null): Decoder | null {
  if (!f) return null;
  if (decoders.has(f.dict)) return decoders.get(f.dict)!;
  let dec: Decoder | null = null;
  const tu = get(f.dict, 'ToUnicode');
  const bytes = tu ? streamBytes(tu) : null;
  let cmap: Map<number, string> | null = null;
  if (bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    cmap = parseToUnicode(s);
    if (!cmap.size) cmap = null;
  }
  if (f.kind === 'simple') {
    const names: (string | undefined)[] = [];
    const enc = get(f.dict, 'Encoding');
    const encName = nameOf(enc) ?? nameOf(get(dictOf(enc), 'BaseEncoding'));
    const isSymbol = f.std14 === 'Symbol' || f.std14 === 'ZapfDingbats';
    if (encName === 'WinAnsiEncoding') winAnsiCodes().forEach((ch, c) => (names[c] = ch));
    else if (!isSymbol) {
      // StandardEncoding / MacRoman agree with ASCII on letters and digits
      for (let c = 32; c < 127; c++) names[c] = String.fromCharCode(c);
      if (encName !== 'MacRomanEncoding') {
        names[39] = '’';
        names[96] = '‘';
      }
    }
    const diffs = get(dictOf(enc), 'Differences');
    if (diffs instanceof PDFArray) {
      let code = 0;
      for (let i = 0; i < diffs.size(); i++) {
        const v = diffs.lookup(i);
        const n = (v as { asNumber?: () => number }).asNumber?.();
        if (typeof n === 'number') code = n;
        else {
          const nm = (v as { decodeText?: () => string }).decodeText?.();
          if (nm !== undefined) names[code++] = nameToText(nm) ?? undefined;
        }
      }
    }
    dec = (code) => cmap?.get(code) ?? names[code] ?? null;
  } else if (cmap) {
    dec = (code) => cmap!.get(code) ?? null;
  }
  decoders.set(f.dict, dec);
  return dec;
}

/* ---------- glyphs and lines ---------- */

export interface Glyph {
  /** index into scan.texts */
  op: number;
  /** position among the op's glyphs */
  gi: number;
  /** which part of the op's string list, and the byte range inside it */
  part: number;
  from: number;
  to: number;
  code: number;
  text: string;
  decoded: boolean;
  /** text matrix just before the glyph */
  tm: M;
  /** offset from the start of the op along the text line, in text space */
  x: number;
  /** advance in text space (spacing and horizontal scaling included) */
  tx: number;
  /** start and end along the line direction, baseline offset, in page space */
  a0: number;
  a1: number;
  b: number;
  size: number;
}

export interface Segment {
  dir: Pt;
  b: number;
  size: number;
  glyphs: Glyph[];
  /** the line's text; virtual spaces are inserted where glyphs leave a word gap */
  text: string;
  /** for every character of `text`: the glyph it belongs to (-1 = virtual space) */
  owner: number[];
  /** first character of each glyph in `text` */
  startOf: number[];
  a0: number;
  a1: number;
}

export interface PageText {
  pageIndex: number;
  scan: PageScan;
  /** glyphs of each op (index = scan.texts index) */
  opGlyphs: Glyph[][];
  segments: Segment[];
  /** some text on the page uses a font whose letters cannot be read back */
  unreadable: boolean;
  /** page box corners in page space */
  box: Pt[];
}

/** The parts a text-showing operator draws: strings and TJ offsets. */
function partsOf(t: TextShow): (Str | number)[] {
  const a = t.op.args;
  if (t.op.op === 'TJ' && Array.isArray(a[0])) return a[0].filter((v): v is Str | number => v instanceof Str || typeof v === 'number');
  const s = (t.op.op === '"' ? a[2] : a[0]) as Str | undefined;
  return s instanceof Str ? [s] : [];
}

const translate = (tx: number, m: M): M => mul([1, 0, 0, 1, tx, 0], m);

/** Per glyph positions, replaying the op the way the interpreter does. */
function glyphsOf(t: TextShow, op: number): Glyph[] {
  const f = t.font;
  const dec = decoderOf(f);
  const th = t.Tz / 100;
  const u = t.dir;
  const n = normal(u);
  const out: Glyph[] = [];
  let tm = t.tm;
  let x = 0;
  const pos = (m: M) => apply(mul(m, t.ctm), 0, t.Ts);
  partsOf(t).forEach((p, part) => {
    if (typeof p === 'number') {
      const d = (-p / 1000) * t.fs * th;
      tm = translate(d, tm);
      x += d;
      return;
    }
    const step = f?.twoByte ? 2 : 1;
    const b = p.bytes;
    for (let i = 0; i + step <= b.length; i += step) {
      const code = step === 2 ? (b[i] << 8) | b[i + 1] : b[i];
      const w = f?.width(code) ?? 500;
      const tx = ((w / 1000) * t.fs + t.Tc + (step === 1 && code === 32 ? t.Tw : 0)) * th;
      const p0 = pos(tm);
      const next = translate(tx, tm);
      const p1 = pos(next);
      const txt = dec ? dec(code) : null;
      out.push({
        op,
        gi: out.length,
        part,
        from: i,
        to: i + step,
        code,
        text: txt ?? '�',
        decoded: txt !== null,
        tm,
        x,
        tx,
        a0: dot(p0, u),
        a1: dot(p1, u),
        b: dot(p0, n),
        size: t.size,
      });
      tm = next;
      x += tx;
    }
  });
  return out;
}

/** Reads the text of one page into lines of glyphs. */
export function indexPage(doc: PDFDocument, pageIndex: number, scan: PageScan = scanPage(doc, pageIndex)): PageText {
  const opGlyphs = scan.texts.map((t, i) => (t.glyphs && t.size > 0.5 ? glyphsOf(t, i) : []));
  let unreadable = false;
  const groups: { dir: Pt; glyphs: Glyph[] }[] = [];
  opGlyphs.forEach((gs, i) => {
    if (!gs.length) return;
    if (gs.some((g) => !g.decoded)) unreadable = true;
    const dir = scan.texts[i].dir;
    let g = groups.find((x) => dot(x.dir, dir) > 0.999);
    if (!g) groups.push((g = { dir, glyphs: [] }));
    g.glyphs.push(...gs);
  });
  const segments: Segment[] = [];
  for (const grp of groups) {
    // rows by baseline
    const rows: { b: number; size: number; glyphs: Glyph[] }[] = [];
    for (const g of [...grp.glyphs].sort((p, q) => q.b - p.b)) {
      const row = rows.find((r) => Math.abs(r.b - g.b) < 0.3 * Math.min(r.size, g.size));
      if (row) {
        row.glyphs.push(g);
        row.size = Math.max(row.size, g.size);
      } else rows.push({ b: g.b, size: g.size, glyphs: [g] });
    }
    for (const r of rows) {
      const gs = r.glyphs.sort((p, q) => p.a0 - q.a0 || p.op - q.op || p.gi - q.gi);
      let cur: Glyph[] = [];
      const flush = () => {
        // trailing spaces belong to nothing
        while (cur.length && !cur[cur.length - 1].text.trim()) cur.pop();
        while (cur.length && !cur[0].text.trim()) cur.shift();
        if (!cur.length) return;
        let text = '';
        const owner: number[] = [];
        const startOf: number[] = [];
        let last: Glyph | null = null;
        cur.forEach((g, k) => {
          if (last && g.a0 - last.a1 > 0.18 * r.size && /\S$/.test(text) && /^\S/.test(g.text)) {
            text += ' ';
            owner.push(-1);
          }
          startOf.push(text.length);
          for (let c = 0; c < g.text.length; c++) owner.push(k);
          text += g.text;
          last = g;
        });
        segments.push({ dir: grp.dir, b: r.b, size: r.size, glyphs: cur, text, owner, startOf, a0: cur[0].a0, a1: Math.max(...cur.map((g) => g.a1)) });
        cur = [];
      };
      let end = -Infinity;
      for (const g of gs) {
        if (cur.length && g.a0 - end > 1.6 * r.size && g.text.trim()) flush();
        cur.push(g);
        end = Math.max(end, g.a1);
      }
      flush();
    }
  }
  // reading order: top to bottom, then left to right (page space)
  const at = (s: Segment): Pt => {
    const n = normal(s.dir);
    return [s.dir[0] * s.a0 + n[0] * s.b, s.dir[1] * s.a0 + n[1] * s.b];
  };
  segments.sort((p, q) => at(q)[1] - at(p)[1] || at(p)[0] - at(q)[0]);
  const page = doc.getPage(pageIndex);
  const cb = page.getCropBox();
  const box: Pt[] = [
    [cb.x, cb.y],
    [cb.x + cb.width, cb.y],
    [cb.x + cb.width, cb.y + cb.height],
    [cb.x, cb.y + cb.height],
  ];
  return { pageIndex, scan, opGlyphs, segments, unreadable, box };
}

/* ---------- finding ---------- */

export interface Match {
  pageIndex: number;
  seg: number;
  /** first and last glyph (indexes into the segment's glyphs) */
  g0: number;
  g1: number;
  /** characters [s, e) of the segment text */
  s: number;
  e: number;
  /** page space: start of the baseline, and the box around the matched text (BL, BR, TR, TL) */
  at: Pt;
  quad: Pt[];
  /** text found exactly as it is on the page */
  found: string;
  id: string;
  /** the match starts or ends inside one glyph (a ligature such as "fi") */
  partial: boolean;
}

/** Number of matches in a plain line of text (for text read by pdf.js). */
export function countIn(text: string, o: FindOptions): number {
  const needle = fold(o.find, o.matchCase);
  const hay = fold(text, o.matchCase);
  if (!needle) return 0;
  let n = 0;
  let from = 0;
  for (;;) {
    const s = hay.indexOf(needle, from);
    if (s < 0) return n;
    const e = s + needle.length;
    const bad = o.wholeWords && ((s > 0 && WORD.test(hay[s - 1]) && WORD.test(hay[s])) || (e < hay.length && WORD.test(hay[e]) && WORD.test(hay[e - 1])));
    if (bad) from = s + 1;
    else {
      n++;
      from = e;
    }
  }
}

const WORD = /[\p{L}\p{N}_]/u;
const fold = (s: string, matchCase: boolean) => {
  let out = '';
  for (const ch of s.replace(/ /g, ' ')) {
    if (matchCase) out += ch;
    else {
      const l = ch.toLowerCase();
      out += l.length === ch.length ? l : ch;
    }
  }
  return out;
};

export const matchId = (pageIndex: number, at: Pt) => `${pageIndex}:${at[0].toFixed(1)},${at[1].toFixed(1)}`;

export function findMatches(pt: PageText, o: FindOptions): Match[] {
  const needle = fold(o.find, o.matchCase);
  if (!needle) return [];
  const out: Match[] = [];
  pt.segments.forEach((sg, si) => {
    const hay = fold(sg.text, o.matchCase);
    let from = 0;
    while (from <= hay.length - needle.length) {
      const s = hay.indexOf(needle, from);
      if (s < 0) break;
      const e = s + needle.length;
      if (o.wholeWords && ((s > 0 && WORD.test(hay[s - 1]) && WORD.test(hay[s])) || (e < hay.length && WORD.test(hay[e]) && WORD.test(hay[e - 1])))) {
        from = s + 1;
        continue;
      }
      // skip virtual spaces at the edges
      let a = s;
      let z = e - 1;
      while (a <= z && sg.owner[a] < 0) a++;
      while (z >= a && sg.owner[z] < 0) z--;
      if (a > z) {
        from = s + 1;
        continue;
      }
      const g0 = sg.owner[a];
      const g1 = sg.owner[z];
      const G0 = sg.glyphs[g0];
      const G1 = sg.glyphs[g1];
      const u = sg.dir;
      const n = normal(u);
      const P = (aa: number, bb: number): Pt => [u[0] * aa + n[0] * bb, u[1] * aa + n[1] * bb];
      const lo = sg.b - 0.24 * sg.size;
      const hi = sg.b + 0.86 * sg.size;
      const at = P(G0.a0, G0.b);
      out.push({
        pageIndex: pt.pageIndex,
        seg: si,
        g0,
        g1,
        s,
        e,
        at,
        quad: [P(G0.a0, lo), P(G1.a1, lo), P(G1.a1, hi), P(G0.a0, hi)],
        found: sg.text.slice(s, e),
        id: matchId(pt.pageIndex, at),
        partial: sg.startOf[g0] !== a || sg.startOf[g1] + G1.text.length !== z + 1,
      });
      from = e;
    }
  });
  return out;
}

/* ---------- planning one page ---------- */

/** Character codes each font is known to have a glyph for (seen drawn somewhere), by character. */
export type SeenCodes = WeakMap<object, Map<string, number>>;

export function collectSeen(pt: PageText, seen: SeenCodes) {
  pt.opGlyphs.forEach((gs, i) => {
    const f = pt.scan.texts[i].font;
    if (!f || !gs.length) return;
    let m = seen.get(f.dict);
    if (!m) seen.set(f.dict, (m = new Map()));
    for (const g of gs) if (g.decoded && [...g.text].length === 1 && !m.has(g.text)) m.set(g.text, g.code);
  });
}

type Piece = Uint8Array | number;

interface Drawn {
  /** what to show: byte strings and TJ offsets (original font), or text (Noto Sans) */
  orig?: Piece[];
  noto?: { face: FaceId; text: string };
  /** width in page space, and in the op's text space */
  width: number;
  tx: number;
}

/** How the replacement will be drawn in the font of op `t`, or why it cannot be. */
function planDraw(t: TextShow, text: string, seen: SeenCodes): Drawn | { why: string } {
  const f = t.font;
  const th = t.Tz / 100;
  const L = mul(t.tm, t.ctm);
  const scaleU = Math.hypot(L[0], L[1]);
  if (!text) return { orig: [], width: 0, tx: 0 };
  if (f && f.kind !== 'type3' && f.widthsKnown) {
    // the original font, when it can draw every character
    const pieces: Piece[] = [];
    let w = 0;
    let ok = true;
    const step = f.twoByte ? 2 : 1;
    const map = seen.get(f.dict);
    const bytes: number[] = [];
    const flush = () => {
      if (bytes.length) pieces.push(Uint8Array.from(bytes.splice(0)));
    };
    for (const ch of text) {
      let code: number | null = null;
      if (reusable(f)) code = winAnsiCode(ch);
      else if (map?.has(ch)) code = map.get(ch)!;
      if (code === null && ch === ' ') {
        // no space glyph in a subset font: leave the room of one
        flush();
        const sp = (f.width(32) && step === 1 ? f.width(32)! : 250);
        pieces.push(-sp);
        w += (sp / 1000) * t.fs * th;
        continue;
      }
      const cw = code === null ? null : f.width(code);
      if (code === null || cw === null) {
        ok = false;
        break;
      }
      if (step === 2) bytes.push(code >> 8, code & 255);
      else bytes.push(code);
      w += ((cw / 1000) * t.fs + t.Tc + (step === 1 && code === 32 ? t.Tw : 0)) * th;
    }
    flush();
    if (ok) return { orig: pieces, width: w * scaleU, tx: w };
  }
  const face = faceOf(f?.bold ?? false, f?.italic ?? false);
  const missing = missingChars(face, text);
  if (missing.length) return { why: `no available font can draw ${missing.slice(0, 3).join(' ')}` };
  const tx = measureFace(face, text, t.fs) * th;
  return { noto: { face, text }, width: tx * scaleU, tx };
}

const fillOp = (c: Color) =>
  c.space === 'gray' ? `${num(c.c[0])} g` : c.space === 'rgb' ? `${c.c.map(num).join(' ')} rg` : c.space === 'cmyk' ? `${c.c.map(num).join(' ')} k` : '0 g';

/** Why op `t` cannot be cut out and drawn again exactly, or undefined when it can. */
function opProblem(t: TextShow, full: boolean): string | undefined {
  if (!t.removable) return t.why ?? 'the text could not be located exactly';
  if (!t.fs || !t.Tz) return 'the text has no size';
  // written again in place, the operator keeps its colour, rendering mode and clipping
  if (!full) return undefined;
  if (t.Tr !== 0 && t.Tr !== 3) return 'the text is outlined or used as a clipping shape';
  if (t.fill.space === 'other') return 'the text uses a colour Kagiz cannot reproduce';
  if (!t.fs || !t.Tz) return 'the text has no size';
  return undefined;
}

export interface Planned {
  match: Match;
  /** set when it cannot be replaced exactly */
  why?: string;
  draw?: Drawn;
  /** extra width the replacement needs (page space, > 0 pushes the rest of the line) */
  extra: number;
  /** the original font could not draw the new text: Noto Sans is used */
  substituted?: string;
}

/** Decides, for every match on the page, whether and how it can be replaced. */
export function planPage(pt: PageText, matches: Match[], replacement: string, seen: SeenCodes): Planned[] {
  const plans: Planned[] = matches.map((m) => {
    const sg = pt.segments[m.seg];
    const glyphs = sg.glyphs.slice(m.g0, m.g1 + 1);
    const t0 = pt.scan.texts[glyphs[0].op];
    if (m.partial) return { match: m, why: 'the match starts or ends inside a joined letter pair', extra: 0 };
    const d = planDraw(t0, replacement, seen);
    if ('why' in d) return { match: m, why: d.why, extra: 0 };
    const inline = canInline();
    const bad = [...new Set(glyphs.map((g) => g.op))]
      .map((i) => {
        const t = pt.scan.texts[i];
        return opProblem(t, !inline || (t === t0 && t.depth > 0 && !!d.noto));
      })
      .find(Boolean);
    if (bad) return { match: m, why: bad, extra: 0 };
    const matchW = sg.glyphs[m.g1].a1 - sg.glyphs[m.g0].a0;
    const extra = d.width - matchW > 0.01 ? d.width - matchW : 0;
    return { match: m, draw: d, extra, substituted: d.noto ? t0.font?.baseFont || 'the original font' : undefined };
  });
  // longer replacements push the rest of their line: it must fit and be movable
  const bySeg = new Map<number, Planned[]>();
  for (const p of plans) if (!p.why) bySeg.set(p.match.seg, [...(bySeg.get(p.match.seg) ?? []), p]);
  for (const [si, list] of bySeg) {
    const longer = list.filter((p) => p.extra > 0);
    if (!longer.length) continue;
    const sg = pt.segments[si];
    const u = sg.dir;
    let limit = Math.max(...pt.box.map((c) => dot(c, u))) - 18;
    for (const other of pt.segments) {
      if (other === sg || dot(other.dir, u) < 0.999 || Math.abs(other.b - sg.b) > 0.6 * sg.size) continue;
      if (other.a0 >= sg.a1 - 0.1) limit = Math.min(limit, other.a0 - 0.3 * sg.size);
    }
    const total = longer.reduce((s, p) => s + p.extra, 0);
    const firstLong = Math.min(...longer.map((p) => p.match.g1));
    const rest = new Set(sg.glyphs.slice(firstLong + 1).map((g) => g.op));
    const restBad = [...rest].map((i) => opProblem(pt.scan.texts[i], !canInline())).find(Boolean);
    let why: string | undefined;
    if (sg.a1 + total > Math.max(limit, sg.a1)) why = 'the longer text would not fit on its line';
    else if (restBad) why = `the rest of the line cannot be moved (${restBad})`;
    if (why) for (const p of longer) {
      p.why = why;
      p.draw = undefined;
      p.extra = 0;
    }
  }
  return plans;
}

/* ---------- writing one page ---------- */

export interface PageOutcome {
  replaced: Planned[];
  failed: Planned[];
  /** the page as it was read before the change */
  pt: PageText;
}

/**
 * Replaces the planned matches on page `pageIndex` of `doc`. `pick` chooses which
 * matches to change (all when absent).
 */
export function replaceOnPage(
  doc: PDFDocument,
  pageIndex: number,
  o: FindOptions,
  replacement: string,
  seen: SeenCodes,
  pick?: (m: Match) => boolean,
): PageOutcome {
  const pe = new PageEdit(doc, pageIndex);
  const pt = indexPage(doc, pageIndex, pe.scan);
  collectSeen(pt, seen);
  const matches = findMatches(pt, o).filter((m) => !pick || pick(m));
  if (!matches.length) return { replaced: [], failed: [], pt };
  const plans = planPage(pt, matches, replacement, seen);
  const ok = plans.filter((p) => !p.why);
  const failed = plans.filter((p) => p.why);
  if (!ok.length) return { replaced: [], failed, pt };

  // per glyph: removed? and how far it moves along its line
  const removed = new Set<Glyph>();
  const shift = new Map<Glyph, number>();
  const touched = new Set<number>();
  const bySeg = new Map<number, Planned[]>();
  for (const p of ok) bySeg.set(p.match.seg, [...(bySeg.get(p.match.seg) ?? []), p]);
  const before = new Map<Planned, number>();
  for (const [si, list] of bySeg) {
    const sg = pt.segments[si];
    list.sort((a, b) => a.match.g0 - b.match.g0);
    let acc = 0;
    let k = 0;
    sg.glyphs.forEach((g, gi) => {
      while (k < list.length && gi > list[k].match.g1) {
        acc += list[k].extra;
        k++;
      }
      if (k < list.length && gi === list[k].match.g0) before.set(list[k], acc);
      const inMatch = k < list.length && gi >= list[k].match.g0 && gi <= list[k].match.g1;
      if (inMatch) {
        removed.add(g);
        touched.add(g.op);
      } else if (acc > 0) {
        shift.set(g, acc);
        touched.add(g.op);
      }
    });
  }

  const editOp = inlineEditor(pe);
  const anchorOp = (p: Planned) => pt.segments[p.match.seg].glyphs[p.match.g0].op;
  const appendedReps: Planned[] = [];

  for (const opi of touched) {
    const t = pt.scan.texts[opi];
    const gs = pt.opGlyphs[opi];
    const th = t.Tz / 100;
    const k = t.fs * th;
    const L = mul(t.tm, t.ctm);
    const scaleU = Math.hypot(L[0], L[1]) || 1;
    const reps = ok.filter((p) => anchorOp(p) === opi);
    const inline = !!editOp && (t.depth === 0 || !reps.some((p) => p.draw?.noto));

    // the operator is written again where it was: same state, same place in the drawing order
    const items: Piece[] = [];
    let out = '';
    let pos = 0;
    let kept = 0;
    const pushNum = (n: number) => {
      if (Math.abs(n) < 1e-4) return;
      const last = items[items.length - 1];
      if (typeof last === 'number') items[items.length - 1] = last + n;
      else items.push(n);
    };
    const moveTo = (x: number) => {
      pushNum((-(x - pos) * 1000) / k);
      pos = x;
    };
    const flushTJ = () => {
      while (items.length && typeof items[items.length - 1] === 'number' && Math.abs(items[items.length - 1] as number) < 1e-4) items.pop();
      if (items.length) out += `[${items.map((x) => (typeof x === 'number' ? num(x) : literal(x))).join(' ')}] TJ `;
      items.length = 0;
    };
    for (const g of gs) {
      const rep = inline ? reps.find((p) => pt.segments[p.match.seg].glyphs[p.match.g0] === g) : undefined;
      if (rep && rep.draw) {
        moveTo(g.x + (before.get(rep) ?? 0) / scaleU);
        const d = rep.draw;
        if (d.noto) {
          flushTJ();
          const f = embedFace(doc, d.noto.face);
          out += `0 Tc /${pe.fontName(f.ref)} ${num(t.fs)} Tf ${(f.encodeText(d.noto.text) as PDFHexString).toString()} Tj /${t.fontRes} ${num(t.fs)} Tf ${num(t.Tc)} Tc `;
        } else {
          for (const piece of d.orig ?? []) {
            if (typeof piece === 'number') pushNum(piece);
            else items.push(piece);
          }
        }
        pos += d.tx;
      }
      if (removed.has(g)) continue;
      kept++;
      if (inline) {
        moveTo(g.x + (shift.get(g) ?? 0) / scaleU);
        items.push(partsBytes(t, g));
        pos += g.tx;
      }
    }
    if (inline) {
      moveTo(t.adv ?? pos);
      flushTJ();
      const lead = t.op.op === "'" ? 'T* ' : t.op.op === '"' ? `${num(t.Tw)} Tw ${num(t.Tc)} Tc T* ` : '';
      editOp!(t.stream, t.op, `${lead}${out}`.trim() || '[] TJ');
      continue;
    }

    // otherwise: cut it out and draw what is left of it at the end of the page
    pe.removeText(t);
    appendedReps.push(...reps);
    if (!kept) continue;
    pos = 0;
    for (const g of gs) {
      if (removed.has(g)) continue;
      moveTo(g.x + (shift.get(g) ?? 0) / scaleU);
      items.push(partsBytes(t, g));
      pos += g.tx;
    }
    flushTJ();
    const fname = pe.fontName(t.fontRaw, t.depth === 0 ? t.fontRes : undefined);
    pe.add(
      `q ${matStr(t.ctm)} cm ${fillOp(t.fill)} BT /${fname} ${num(t.fs)} Tf ${num(t.Tc)} Tc ${num(t.Tw)} Tw ${num(t.Tz)} Tz ${num(t.Ts)} Ts ${num(t.Tr)} Tr ${matStr(t.tm)} Tm ${out} ET Q`,
    );
  }

  // replacements whose operator could not be written in place
  for (const p of appendedReps) {
    const sg = pt.segments[p.match.seg];
    const g0 = sg.glyphs[p.match.g0];
    const t = pt.scan.texts[g0.op];
    const d = p.draw!;
    if (!d.noto && !d.orig?.length) continue;
    const L = mul(t.tm, t.ctm);
    const scaleU = Math.hypot(L[0], L[1]) || 1;
    const tm = translate((before.get(p) ?? 0) / scaleU, g0.tm);
    let head: string;
    let show: string;
    if (d.noto) {
      const f = embedFace(doc, d.noto.face);
      head = `/${pe.fontName(f.ref)} ${num(t.fs)} Tf 0 Tc 0 Tw`;
      show = `${(f.encodeText(d.noto.text) as PDFHexString).toString()} Tj`;
    } else {
      head = `/${pe.fontName(t.fontRaw, t.depth === 0 ? t.fontRes : undefined)} ${num(t.fs)} Tf ${num(t.Tc)} Tc ${num(t.Tw)} Tw`;
      show = `[${d.orig!.map((x) => (typeof x === 'number' ? num(x) : literal(x))).join(' ')}] TJ`;
    }
    pe.add(`q ${matStr(t.ctm)} cm ${fillOp(t.fill)} BT ${head} ${num(t.Tz)} Tz ${num(t.Ts)} Ts ${num(t.Tr)} Tr ${matStr(tm)} Tm ${show} ET Q`);
  }
  pe.commit();
  return { replaced: ok, failed, pt };
}

/** The bytes of one glyph of op `t`. */
function partsBytes(t: TextShow, g: Glyph): Uint8Array {
  const p = partsOf(t)[g.part] as Str;
  return p.bytes.slice(g.from, g.to);
}

type OpEditor = (stream: number, op: Op, text: string) => void;

/**
 * PageEdit's own operator rewrite (it is private there): writing an operator again in
 * place keeps the drawing order, clipping and graphics state exactly as they were.
 * Null when that method is not there; everything then goes through removeText.
 */
function inlineEditor(pe: PageEdit): OpEditor | null {
  const fn = (pe as unknown as { edit?: OpEditor }).edit;
  return typeof fn === 'function' ? fn.bind(pe) : null;
}

export const canInline = () => typeof (PageEdit.prototype as unknown as { edit?: unknown }).edit === 'function';

/** Where a replacement was drawn (page space), so a later search can step over it. */
export interface Region {
  pageIndex: number;
  dir: Pt;
  b: number;
  a0: number;
  a1: number;
}

export function regionOf(p: Planned, pt: PageText): Region {
  const sg = pt.segments[p.match.seg];
  const g0 = sg.glyphs[p.match.g0];
  return { pageIndex: p.match.pageIndex, dir: sg.dir, b: g0.b, a0: g0.a0, a1: g0.a0 + (p.draw?.width ?? 0) };
}

export function inRegion(m: Match, pt: PageText, regions: Region[]): boolean {
  const sg = pt.segments[m.seg];
  const g = sg.glyphs[m.g0];
  return regions.some(
    (r) => r.pageIndex === m.pageIndex && dot(r.dir, sg.dir) > 0.999 && Math.abs(r.b - g.b) < 0.3 * sg.size && g.a0 >= r.a0 - 0.5 && g.a0 < r.a1 - 0.5,
  );
}
