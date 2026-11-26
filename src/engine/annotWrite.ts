import { PDFArray, PDFHexString, PDFName, PDFString, type PDFDocument, type PDFFont, type PDFPage, type PDFRef } from '@cantoo/pdf-lib';
import { unzlibSync, zlibSync } from 'fflate';
import {
  arrowHead,
  bounds,
  calloutJoint,
  cloudBulge,
  cloudPath,
  frameOf,
  headSize,
  hexToRgb,
  LINE_AT,
  NOTE_SIZE,
  type Annot,
  type AnnotKind,
  type Art,
  type Frame,
  type StampImage,
} from '../annot';
import { embedTextFont, PAD, textLines } from './fonts';

// pdf-lib literal dictionaries: plain strings become PDF names, numbers and arrays map directly.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Dict = Record<string, any>;

const n = (v: number) => String(Math.round(v * 100) / 100);
const pt = (x: number, y: number) => `${n(x)} ${n(y)}`;
const rgbOf = (hex: string) => hexToRgb(hex).map(n).join(' ');

/** Point on the left and right edge of a quad, `f` of the way up from its bottom edge. */
function across(q: number[], f: number): number[] {
  return [q[0] + (q[6] - q[0]) * f, q[1] + (q[7] - q[1]) * f, q[2] + (q[4] - q[2]) * f, q[3] + (q[5] - q[3]) * f];
}

const quadHeight = (q: number[]) => Math.hypot(q[6] - q[0], q[7] - q[1]);

/** What a writer produces for one annotation; the shared part (Rect, AP, colour, opacity) is added by writeAnnots. */
interface Written {
  subtype: string;
  /** appearance stream content, in user space */
  ops: string;
  /** annotation rectangle (also the appearance BBox) */
  rect: number[];
  extra?: Dict;
  resources?: Dict;
  /** blend mode for the appearance (highlights multiply) */
  blend?: string;
}

interface Ctx {
  doc: PDFDocument;
  font: () => { font: PDFFont; unicode: boolean };
  /** the image XObject of a picture, embedded once per document */
  image: (img: StampImage) => PDFRef;
}

type Writer = (a: Annot, ctx: Ctx) => Written | null;

/** A UTF-16 text string, so any language survives. */
const text = (s: string) => PDFHexString.fromText(s);

const fillOps = (a: Annot) => (a.fill ? `${rgbOf(a.fill)} rg ` : '');
const paint = (a: Annot) => (a.fill ? (a.width > 0 ? 'B' : 'f') : 'S');

function markup(a: Annot): Written | null {
  const quads = a.quads ?? [];
  if (!quads.length) return null;
  const col = rgbOf(a.color);
  // QuadPoints order used by every viewer in practice: TL, TR, BL, BR.
  const extra: Dict = { QuadPoints: quads.flatMap((q) => [q[6], q[7], q[4], q[5], q[0], q[1], q[2], q[3]]) };
  // the marked words, as other editors list them (the excerpt itself also travels in KagizData)
  if (a.excerpt) extra.Contents = text(a.excerpt);
  const rect = bounds(quads.flat());
  if (a.kind === 'highlight') {
    return {
      subtype: 'Highlight',
      blend: 'Multiply',
      rect,
      extra,
      ops:
        `${col} rg ` +
        quads.map((q) => `${pt(q[0], q[1])} m ${pt(q[2], q[3])} l ${pt(q[4], q[5])} l ${pt(q[6], q[7])} l h f`).join(' '),
    };
  }
  let pad = 0;
  const ops =
    `${col} RG ` +
    quads
      .map((q) => {
        const l = across(q, LINE_AT[a.kind as 'underline' | 'strike']);
        const w = Math.max(0.6, quadHeight(q) * 0.06);
        pad = Math.max(pad, w);
        return `${n(w)} w ${pt(l[0], l[1])} m ${pt(l[2], l[3])} l S`;
      })
      .join(' ');
  return { subtype: a.kind === 'underline' ? 'Underline' : 'StrikeOut', rect: bounds(quads.flat(), pad), extra, ops };
}

function ink(a: Annot): Written | null {
  const paths = (a.paths ?? []).filter((p) => p.length >= 2);
  if (!paths.length) return null;
  const w = a.width;
  return {
    subtype: 'Ink',
    rect: bounds(paths.flat(), w),
    extra: { InkList: paths, BS: { W: w, S: 'S' } },
    ops:
      `1 J 1 j ${n(w)} w ${rgbOf(a.color)} RG ` +
      paths
        .map((p) => {
          let s = `${pt(p[0], p[1])} m`;
          if (p.length === 2) s += ` ${pt(p[0] + 0.01, p[1])} l`;
          for (let i = 2; i < p.length; i += 2) s += ` ${pt(p[i], p[i + 1])} l`;
          return `${s} S`;
        })
        .join(' '),
  };
}

function shape(a: Annot): Written | null {
  const p = a.pts;
  if (!p || p.length < 4) return null;
  const [x0, y0, x1, y1] = p;
  const w = a.width;
  const head = `${n(w)} w ${rgbOf(a.color)} RG ${fillOps(a)}`;
  const interior = a.fill ? { IC: hexToRgb(a.fill) } : {};
  const border = { BS: { W: w, S: 'S' } };
  if (a.kind === 'rect') {
    return {
      subtype: 'Square',
      rect: bounds(p, w),
      extra: { ...border, ...interior },
      ops: `${head}${pt(Math.min(x0, x1), Math.min(y0, y1))} ${n(Math.abs(x1 - x0))} ${n(Math.abs(y1 - y0))} re ${paint(a)}`,
    };
  }
  if (a.kind === 'ellipse') {
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    const rx = Math.abs(x1 - x0) / 2;
    const ry = Math.abs(y1 - y0) / 2;
    const k = 0.5523;
    return {
      subtype: 'Circle',
      rect: bounds(p, w),
      extra: { ...border, ...interior },
      ops:
        `${head}${pt(cx + rx, cy)} m ` +
        `${pt(cx + rx, cy + ry * k)} ${pt(cx + rx * k, cy + ry)} ${pt(cx, cy + ry)} c ` +
        `${pt(cx - rx * k, cy + ry)} ${pt(cx - rx, cy + ry * k)} ${pt(cx - rx, cy)} c ` +
        `${pt(cx - rx, cy - ry * k)} ${pt(cx - rx * k, cy - ry)} ${pt(cx, cy - ry)} c ` +
        `${pt(cx + rx * k, cy - ry)} ${pt(cx + rx, cy - ry * k)} ${pt(cx + rx, cy)} c ${paint(a)}`,
    };
  }
  if (a.kind === 'cloud') {
    const { start, segs } = cloudPath(p, w);
    // a Square with a cloudy border effect: other editors keep it a cloud
    return {
      subtype: 'Square',
      rect: bounds(p, cloudBulge(w) + w),
      extra: { ...border, ...interior, BE: { S: 'C', I: 1 } },
      ops: `1 j ${head}${pt(start[0], start[1])} m ${segs.map((s) => `${pt(s[0], s[1])} ${pt(s[2], s[3])} ${pt(s[4], s[5])} c`).join(' ')} h ${paint(a)}`,
    };
  }
  // line and arrow
  const extra: Dict = { L: [x0, y0, x1, y1], ...border };
  let ops = `1 J 1 j ${head}${pt(x0, y0)} m ${pt(x1, y1)} l S`;
  let pad = w;
  if (a.kind === 'arrow') {
    const size = headSize(w);
    const [h0, h1] = arrowHead(x0, y0, x1, y1, size);
    extra.LE = ['None', 'OpenArrow'];
    pad = size;
    ops += ` ${pt(h0[0], h0[1])} m ${pt(x1, y1)} l ${pt(h1[0], h1[1])} l S`;
  }
  return { subtype: 'Line', rect: bounds(p, pad), extra, ops };
}

function poly(a: Annot): Written | null {
  const p = a.pts ?? [];
  const closed = a.kind === 'polygon';
  if (p.length < (closed ? 6 : 4)) return null;
  const w = a.width;
  let path = `${pt(p[0], p[1])} m`;
  for (let i = 2; i + 1 < p.length; i += 2) path += ` ${pt(p[i], p[i + 1])} l`;
  return {
    subtype: closed ? 'Polygon' : 'PolyLine',
    rect: bounds(p, w),
    extra: { Vertices: p, BS: { W: w, S: 'S' }, ...(closed && a.fill ? { IC: hexToRgb(a.fill) } : {}) },
    ops: `1 J 1 j ${n(w)} w ${rgbOf(a.color)} RG ${closed ? fillOps(a) : ''}${path}${closed ? ` h ${paint(a)}` : ' S'}`,
  };
}

const cm = (f: Frame) => `${n(f.c)} ${n(f.s)} ${n(-f.s)} ${n(f.c)} ${n(f.ox)} ${n(f.oy)} cm`;

/** Hex glyph codes of a line; with the fallback font, characters it cannot show become '?'. */
function encode(font: PDFFont, unicode: boolean, line: string): string {
  if (unicode) return font.encodeText(line).toString();
  let safe = '';
  for (const ch of line) {
    try {
      font.encodeText(ch);
      safe += ch;
    } catch {
      safe += '?';
    }
  }
  return font.encodeText(safe).toString();
}

/** The frame, background, border and text of a text box or callout, in its upright frame. */
function textFrameOps(a: Annot, ctx: Ctx): { ops: string; resources: Dict } {
  const { font, unicode } = ctx.font();
  const { lines, size, asc, lh, frame } = textLines(a);
  const col = rgbOf(a.color);
  let ops = `q ${cm(frame)} `;
  if (a.fill) ops += `${rgbOf(a.fill)} rg 0 0 ${n(frame.tw)} ${n(frame.th)} re f `;
  if (a.width > 0) {
    const bw = a.width;
    ops += `${n(bw)} w ${col} RG ${pt(bw / 2, bw / 2)} ${n(frame.tw - bw)} ${n(frame.th - bw)} re S `;
  }
  ops += `BT /F0 ${n(size)} Tf ${col} rg `;
  lines.forEach((line, i) => {
    if (!line) return;
    ops += `1 0 0 1 ${n(PAD)} ${n(frame.th - PAD - asc - i * lh)} Tm ${encode(font, unicode, line)} Tj `;
  });
  ops += 'ET Q';
  return { ops, resources: { Font: { F0: font.ref } } };
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Default appearance and rich text keys other editors use to re-edit a FreeText. */
function freeTextKeys(a: Annot): Dict {
  const [r, g, b] = hexToRgb(a.color);
  const size = a.size ?? 12;
  const body = (a.text ?? '')
    .split(/\r?\n/)
    .map((l) => `<p>${escapeXml(l) || '&#160;'}</p>`)
    .join('');
  return {
    DA: PDFString.of(`/Helv ${n(size)} Tf ${n(r)} ${n(g)} ${n(b)} rg`),
    DS: text(`font: ${n(size)}pt 'Noto Sans', sans-serif; color: ${a.color}`),
    RC: text(
      `<?xml version="1.0"?><body xmlns="http://www.w3.org/1999/xhtml" xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" xfa:APIVersion="Acrobat:11.0.0" xfa:spec="2.0.2" style="font-size:${n(size)}pt;color:${a.color}">${body}</body>`,
    ),
    Contents: text(a.text ?? ''),
    ...(a.rot ? { Rotate: a.rot } : {}),
    BS: { W: a.width, S: 'S' },
    ...(a.fill ? { IC: hexToRgb(a.fill) } : {}),
  };
}

function freeText(a: Annot, ctx: Ctx): Written | null {
  if (!a.box) return null;
  const { ops, resources } = textFrameOps(a, ctx);
  const typewriter = !a.fill && a.width === 0;
  return {
    subtype: 'FreeText',
    rect: a.box,
    ops,
    resources,
    extra: { ...freeTextKeys(a), IT: typewriter ? 'FreeTextTypeWriter' : 'FreeText' },
  };
}

function callout(a: Annot, ctx: Ctx): Written | null {
  if (!a.box || !a.pts || a.pts.length < 2) return null;
  const tip = a.pts.slice(0, 2);
  const joint = calloutJoint(a.box, tip);
  const lw = Math.max(0.75, a.width);
  const size = headSize(lw);
  const [h0, h1] = arrowHead(joint[0], joint[1], tip[0], tip[1], size);
  const frame = textFrameOps(a, ctx);
  const leader =
    `q 1 J 1 j ${n(lw)} w ${rgbOf(a.color)} RG ${pt(joint[0], joint[1])} m ${pt(tip[0], tip[1])} l S ` +
    `${pt(h0[0], h0[1])} m ${pt(tip[0], tip[1])} l ${pt(h1[0], h1[1])} l S Q `;
  const rect = bounds([...a.box, ...tip], size + lw);
  return {
    subtype: 'FreeText',
    rect,
    ops: leader + frame.ops,
    resources: frame.resources,
    extra: {
      ...freeTextKeys(a),
      IT: 'FreeTextCallout',
      CL: [tip[0], tip[1], joint[0], joint[1]],
      LE: 'OpenArrow',
      // inset of the text frame inside Rect
      RD: [a.box[0] - rect[0], a.box[1] - rect[1], rect[2] - a.box[2], rect[3] - a.box[3]],
    },
  };
}

/** The sticky note icon, in a 20 x 20 upright frame (PDF coordinates, y up). */
export const NOTE_ICON = {
  bubble:
    'M3 18.5 L17 18.5 C18.1 18.5 19 17.6 19 16.5 L19 7.5 C19 6.4 18.1 5.5 17 5.5 L10 5.5 L5.5 1.5 L6 5.5 L3 5.5 C1.9 5.5 1 6.4 1 7.5 L1 16.5 C1 17.6 1.9 18.5 3 18.5 Z',
  lines: 'M5 14.5 L15 14.5 M5 10 L12.5 10',
};

/** SVG path data (y up, as in NOTE_ICON) to PDF operators. */
function svgToOps(d: string): string {
  return d
    .replace(/([MLC])/g, ' $1 ')
    .trim()
    .split(/\s+(?=[MLCZ])/)
    .map((cmd) => {
      const op = cmd[0];
      const nums = cmd.slice(1).trim().split(/[\s,]+/).filter(Boolean).join(' ');
      return op === 'M' ? `${nums} m` : op === 'L' ? `${nums} l` : op === 'C' ? `${nums} c` : 'h';
    })
    .join(' ');
}

function note(a: Annot): Written | null {
  if (!a.box) return null;
  const f = frameOf(a.box, a.rot);
  const k = f.tw / NOTE_SIZE;
  return {
    subtype: 'Text',
    rect: a.box,
    ops:
      `q ${cm(f)} ${n(k)} 0 0 ${n(k)} 0 0 cm 1 j 0.9 w 0.1 0.11 0.11 RG ${rgbOf(a.color)} rg ` +
      `${svgToOps(NOTE_ICON.bubble)} B 1.1 w 1 J ${svgToOps(NOTE_ICON.lines)} S Q`,
    extra: { Contents: text(a.text ?? ''), Name: 'Comment', Open: false },
  };
}

/* ---------- images and stamps ---------- */

/** Numbers for scale factors: more precision than coordinates need. */
const n4 = (v: number) => String(Math.round(v * 10000) / 10000);

/** SVG path data (absolute M L Q C Z, y up) to PDF path operators; quadratic curves become cubic. */
export function pathOps(d: string): string {
  const out: string[] = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  for (const m of d.matchAll(/([MLQCZ])([^MLQCZ]*)/gi)) {
    const op = m[1].toUpperCase();
    const body = m[2].trim();
    const v = body ? body.split(/[\s,]+/).map(Number) : [];
    if (op === 'M' && v.length >= 2) {
      [cx, cy] = [v[0], v[1]];
      [sx, sy] = [cx, cy];
      out.push(`${pt(cx, cy)} m`);
      for (let i = 2; i + 1 < v.length; i += 2) {
        [cx, cy] = [v[i], v[i + 1]];
        out.push(`${pt(cx, cy)} l`);
      }
    } else if (op === 'L') {
      for (let i = 0; i + 1 < v.length; i += 2) {
        [cx, cy] = [v[i], v[i + 1]];
        out.push(`${pt(cx, cy)} l`);
      }
    } else if (op === 'C') {
      for (let i = 0; i + 5 < v.length; i += 6) {
        out.push(`${pt(v[i], v[i + 1])} ${pt(v[i + 2], v[i + 3])} ${pt(v[i + 4], v[i + 5])} c`);
        [cx, cy] = [v[i + 4], v[i + 5]];
      }
    } else if (op === 'Q') {
      for (let i = 0; i + 3 < v.length; i += 4) {
        const [qx, qy, x, y] = [v[i], v[i + 1], v[i + 2], v[i + 3]];
        const c1 = [cx + ((qx - cx) * 2) / 3, cy + ((qy - cy) * 2) / 3];
        const c2 = [x + ((qx - x) * 2) / 3, y + ((qy - y) * 2) / 3];
        out.push(`${pt(c1[0], c1[1])} ${pt(c2[0], c2[1])} ${pt(x, y)} c`);
        [cx, cy] = [x, y];
      }
    } else if (op === 'Z') {
      out.push('h');
      [cx, cy] = [sx, sy];
    }
  }
  return out.join(' ');
}

/** Vector artwork as PDF operators, in its own w x h space. */
function artOps(art: Art): string {
  return art.paths
    .map((p) => {
      let s = '';
      if (p.fill) s += `${rgbOf(p.fill)} rg `;
      if (p.stroke) s += `${rgbOf(p.stroke)} RG ${n(p.width ?? 1)} w 1 J 1 j `;
      return `${s}${pathOps(p.d)} ${p.fill && p.stroke ? 'B' : p.fill ? 'f' : 'S'}`;
    })
    .join(' ');
}

function stamp(a: Annot, ctx: Ctx): Written | null {
  if (!a.box) return null;
  const f = frameOf(a.box, a.rot);
  if (f.tw <= 0 || f.th <= 0) return null;
  const extra: Dict = { Contents: text(a.label ?? 'Image'), ...(a.rot ? { Rotate: a.rot } : {}) };
  if (a.image) {
    const ref = ctx.image(a.image);
    return {
      subtype: 'Stamp',
      rect: a.box,
      ops: `q ${cm(f)} ${n4(f.tw)} 0 0 ${n4(f.th)} 0 0 cm /Im0 Do Q`,
      resources: { XObject: { Im0: ref } },
      extra,
    };
  }
  if (a.art && a.art.w > 0 && a.art.h > 0) {
    return {
      subtype: 'Stamp',
      rect: a.box,
      ops: `q ${cm(f)} ${n4(f.tw / a.art.w)} 0 0 ${n4(f.th / a.art.h)} 0 0 cm ${artOps(a.art)} Q`,
      extra,
    };
  }
  return null;
}

/** Size and colour layout of a JPEG, from its frame header. */
export function jpegInfo(bytes: Uint8Array): { width: number; height: number; bpc: number; channels: number } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint16(0) !== 0xffd8) throw new Error('not a JPEG file');
  let pos = 2;
  while (pos + 9 < dv.byteLength) {
    const marker = dv.getUint16(pos);
    pos += 2;
    if (marker >= 0xffc0 && marker <= 0xffcf && marker !== 0xffc4 && marker !== 0xffc8 && marker !== 0xffcc) {
      return { bpc: dv.getUint8(pos + 2), height: dv.getUint16(pos + 3), width: dv.getUint16(pos + 5), channels: dv.getUint8(pos + 7) };
    }
    pos += dv.getUint16(pos);
  }
  throw new Error('JPEG without a frame header');
}

export interface Pixels {
  width: number;
  height: number;
  /** 3 bytes per pixel */
  rgb: Uint8Array;
  /** 1 byte per pixel, absent when every pixel is opaque */
  alpha?: Uint8Array;
}

/** Decodes a PNG synchronously (any colour type and bit depth, not interlaced) to 8-bit RGB and alpha. */
export function decodePng(bytes: Uint8Array): Pixels {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0) !== 0x89504e47) throw new Error('not a PNG file');
  let pos = 8;
  let width = 0;
  let height = 0;
  let depth = 8;
  let ctype = 6;
  let interlace = 0;
  let palette: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (pos + 8 <= bytes.length) {
    const len = dv.getUint32(pos);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const data = bytes.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = dv.getUint32(pos + 8);
      height = dv.getUint32(pos + 12);
      depth = data[8];
      ctype = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!width || !height || interlace) throw new Error('unsupported PNG layout');
  const joined = new Uint8Array(idat.reduce((t, d) => t + d.length, 0));
  idat.reduce((o, d) => (joined.set(d, o), o + d.length), 0);
  const raw = unzlibSync(joined);
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[ctype];
  if (!channels) throw new Error('unsupported PNG colour type');
  const bitsPP = channels * depth;
  const stride = Math.ceil((width * bitsPP) / 8);
  const bpp = Math.max(1, bitsPP >> 3);
  const img = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = img.subarray(y * stride, (y + 1) * stride);
    const up = y ? img.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? row[i - bpp] : 0;
      const b = up ? up[i] : 0;
      const c = up && i >= bpp ? up[i - bpp] : 0;
      let v = src[i];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[i] = v & 255;
    }
  }
  const max = (1 << depth) - 1;
  // one sample as stored (16-bit samples whole)
  const rawSample = (y: number, x: number, ch: number) => {
    const base = y * stride;
    if (depth === 16) return (img[base + (x * channels + ch) * 2] << 8) | img[base + (x * channels + ch) * 2 + 1];
    if (depth === 8) return img[base + x * channels + ch];
    const bit = (x * channels + ch) * depth;
    return (img[base + (bit >> 3)] >> (8 - depth - (bit & 7))) & max;
  };
  // one sample scaled to 8 bits (palette indexes stay indexes)
  const sample = (y: number, x: number, ch: number) => {
    const v = rawSample(y, x, ch);
    if (depth === 8 || ctype === 3) return v;
    return depth === 16 ? v >> 8 : Math.round((v * 255) / max);
  };
  const tv = trns && trns.length >= 2 ? new DataView(trns.buffer, trns.byteOffset, trns.byteLength) : null;
  const rgb = new Uint8Array(width * height * 3);
  const alpha = new Uint8Array(width * height);
  let opaque = true;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = y * width + x;
      let r: number;
      let g: number;
      let b: number;
      let al = 255;
      if (ctype === 3) {
        const idx = sample(y, x, 0);
        r = palette?.[idx * 3] ?? 0;
        g = palette?.[idx * 3 + 1] ?? 0;
        b = palette?.[idx * 3 + 2] ?? 0;
        if (trns && idx < trns.length) al = trns[idx];
      } else if (ctype === 0 || ctype === 4) {
        r = g = b = sample(y, x, 0);
        if (ctype === 4) al = sample(y, x, 1);
        else if (tv && rawSample(y, x, 0) === tv.getUint16(0)) al = 0;
      } else {
        r = sample(y, x, 0);
        g = sample(y, x, 1);
        b = sample(y, x, 2);
        if (ctype === 6) al = sample(y, x, 3);
        else if (tv && trns!.length >= 6 && rawSample(y, x, 0) === tv.getUint16(0) && rawSample(y, x, 1) === tv.getUint16(2) && rawSample(y, x, 2) === tv.getUint16(4)) al = 0;
      }
      rgb[o * 3] = r;
      rgb[o * 3 + 1] = g;
      rgb[o * 3 + 2] = b;
      alpha[o] = al;
      if (al !== 255) opaque = false;
    }
  }
  return { width, height, rgb, ...(opaque ? {} : { alpha }) };
}

let crcTable: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Encodes 8-bit RGB (+ alpha) pixels as a PNG. */
export function encodePng(p: Pixels): Uint8Array {
  const ch = p.alpha ? 4 : 3;
  const stride = p.width * ch + 1;
  const raw = new Uint8Array(stride * p.height);
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      const o = y * p.width + x;
      const d = y * stride + 1 + x * ch;
      raw[d] = p.rgb[o * 3];
      raw[d + 1] = p.rgb[o * 3 + 1];
      raw[d + 2] = p.rgb[o * 3 + 2];
      if (p.alpha) raw[d + 3] = p.alpha[o];
    }
  }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const hv = new DataView(ihdr.buffer);
  hv.setUint32(0, p.width);
  hv.setUint32(4, p.height);
  ihdr[8] = 8;
  ihdr[9] = p.alpha ? 6 : 2;
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlibSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((t, x) => t + x.length, 0));
  parts.reduce((o, x) => (out.set(x, o), o + x.length), 0);
  return out;
}

/** Writes a picture as an image XObject; PNG transparency becomes a soft mask. */
function embedImage(doc: PDFDocument, img: StampImage): PDFRef {
  const pdf = doc.context;
  if (img.type === 'jpeg') {
    const info = jpegInfo(img.bytes);
    const space = info.channels === 1 ? 'DeviceGray' : info.channels === 4 ? 'DeviceCMYK' : 'DeviceRGB';
    return pdf.register(
      pdf.stream(img.bytes, {
        Type: 'XObject',
        Subtype: 'Image',
        Width: info.width,
        Height: info.height,
        BitsPerComponent: info.bpc,
        ColorSpace: space,
        Filter: 'DCTDecode',
        ...(info.channels === 4 ? { Decode: [1, 0, 1, 0, 1, 0, 1, 0] } : {}),
      }),
    );
  }
  const px = decodePng(img.bytes);
  const base = { Type: 'XObject', Subtype: 'Image', Width: px.width, Height: px.height, BitsPerComponent: 8 };
  const smask = px.alpha ? pdf.register(pdf.flateStream(px.alpha, { ...base, ColorSpace: 'DeviceGray' })) : undefined;
  return pdf.register(pdf.flateStream(px.rgb, { ...base, ColorSpace: 'DeviceRGB', ...(smask ? { SMask: smask } : {}) }));
}

const imageRefs = new WeakMap<PDFDocument, Map<Uint8Array, PDFRef>>();
/** The same picture placed several times (a signature on every page) is stored once. */
function imageCache(doc: PDFDocument) {
  let m = imageRefs.get(doc);
  if (!m) imageRefs.set(doc, (m = new Map()));
  return m;
}

/* ---------- reading back (see annotRead.ts) ---------- */

/** /Type of the stream that holds an annotation's own description. */
export const DATA_TYPE = 'KagizAnnotData';
/** Key of that stream in the annotation dictionary. */
export const DATA_KEY = 'KagizData';
export const DATA_VERSION = 1;

/** What is stored with each annotation so that reopening the file gives it back exactly. */
export interface StoredAnnot {
  v: number;
  /** the annotation rectangle as written: a different one means another program changed it */
  rect: number[];
  /** the annotation without id and page; an image keeps only its type (the pixels are the appearance's) */
  a: Omit<Annot, 'id' | 'pageKey' | 'image'> & { image?: { type: 'png' | 'jpeg' } };
}

/** One writer per kind. A new kind adds an entry here. */
const WRITERS: Record<AnnotKind, Writer> = {
  highlight: markup,
  underline: markup,
  strike: markup,
  ink,
  rect: shape,
  ellipse: shape,
  cloud: shape,
  line: shape,
  arrow: shape,
  polygon: poly,
  polyline: poly,
  text: freeText,
  callout,
  note,
  stamp,
};

/**
 * Writes annotations as real PDF annotation objects, each with its own appearance
 * stream, so they look the same in every viewer and stay editable in other editors.
 */
export function writeAnnots(doc: PDFDocument, page: PDFPage, annots: Annot[]) {
  const pdf = doc.context;
  const now = PDFString.fromDate(new Date());
  const images = imageCache(doc);
  const ctx: Ctx = {
    doc,
    font: () => embedTextFont(doc),
    image: (img) => {
      let ref = images.get(img.bytes);
      if (!ref) images.set(img.bytes, (ref = embedImage(doc, img)));
      return ref;
    },
  };

  for (const a of annots) {
    let out: Written | null = null;
    try {
      out = WRITERS[a.kind]?.(a, ctx) ?? null;
    } catch (e) {
      console.error(`annotation ${a.id} (${a.kind}) could not be written`, e);
    }
    if (!out) continue;
    const [r, g, b] = hexToRgb(a.color);
    const opacity = a.opacity ?? 1;
    // transparency and blending go through an ExtGState
    const gs: Dict = {};
    if (out.blend) gs.BM = out.blend;
    if (opacity < 1) {
      gs.CA = opacity;
      gs.ca = opacity;
    }
    const hasGs = Object.keys(gs).length > 0;
    const resources: Dict = { ...(out.resources ?? {}) };
    if (hasGs) resources.ExtGState = { GS0: { Type: 'ExtGState', ...gs } };
    const ops = `${hasGs ? '/GS0 gs ' : ''}${out.ops}`;
    const appearance = pdf.register(
      pdf.stream(ops, {
        Type: 'XObject',
        Subtype: 'Form',
        FormType: 1,
        BBox: out.rect,
        ...(Object.keys(resources).length ? { Resources: resources } : {}),
      }),
    );
    // the annotation's own description, so reopening the file gives it back exactly
    const { id: _id, pageKey: _page, image, ...rest } = a;
    const stored: StoredAnnot = { v: DATA_VERSION, rect: out.rect, a: { ...rest, ...(image ? { image: { type: image.type } } : {}) } };
    const data = pdf.register(pdf.flateStream(new TextEncoder().encode(JSON.stringify(stored)), { Type: DATA_TYPE }));
    const dict = pdf.obj({
      Type: 'Annot',
      Subtype: out.subtype,
      Rect: out.rect,
      C: [r, g, b],
      F: 4, // print
      NM: PDFString.of(a.id),
      T: PDFString.of('Kagiz'),
      M: now,
      AP: { N: appearance },
      ...(opacity < 1 ? { CA: opacity } : {}),
      ...(out.extra ?? {}),
      [DATA_KEY]: data,
    });
    // straight into /Annots: page.node.addAnnot() would also "normalise" the page,
    // wrapping its content in another q/Q pair on every save
    const key = PDFName.of('Annots');
    let list = page.node.lookup(key);
    if (!(list instanceof PDFArray)) {
      list = pdf.obj([]);
      page.node.set(key, list);
    }
    (list as PDFArray).push(pdf.register(dict));
  }
}
