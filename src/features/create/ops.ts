// Making new PDFs from nothing, from text and from a picture. No dialogs in here:
// every function takes plain options and returns the bytes of the new file.
import { PDFDocument, StandardFonts, rgb, type PDFFont } from '@cantoo/pdf-lib';
import { canvasToBytes, MM } from '../app';
import { embedTextFont, layout, loadFont } from '../../engine/fonts';

export type PageSizeId = 'a4' | 'a3' | 'a5' | 'letter' | 'legal';

/** Portrait sizes in millimetres. */
export const PAGE_SIZES: { id: PageSizeId; label: string; w: number; h: number }[] = [
  { id: 'a4', label: 'A4 (210 × 297 mm)', w: 210, h: 297 },
  { id: 'letter', label: 'Letter (216 × 279 mm)', w: 215.9, h: 279.4 },
  { id: 'legal', label: 'Legal (216 × 356 mm)', w: 215.9, h: 355.6 },
  { id: 'a3', label: 'A3 (297 × 420 mm)', w: 297, h: 420 },
  { id: 'a5', label: 'A5 (148 × 210 mm)', w: 148, h: 210 },
];

/** Width and height in points. */
export function pageSizePt(id: PageSizeId, landscape: boolean): [number, number] {
  const s = PAGE_SIZES.find((p) => p.id === id) ?? PAGE_SIZES[0];
  const w = s.w * MM;
  const h = s.h * MM;
  return landscape ? [h, w] : [w, h];
}

/* ---------- blank ---------- */

export async function blankPdf(size: PageSizeId, landscape: boolean, pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const [w, h] = pageSizePt(size, landscape);
  for (let i = 0; i < Math.max(1, pages); i++) doc.addPage([w, h]);
  return doc.save();
}

/* ---------- text ---------- */

export interface TextOptions {
  size: PageSizeId;
  landscape: boolean;
  /** font size in points */
  fontSize: number;
  /** all four margins, millimetres */
  margin: number;
  numbers: boolean;
  /** fixed-width letters (keeps columns lined up), Latin text only */
  fixed: boolean;
}

/** Reads a text file's bytes: UTF-8 (with or without BOM), UTF-16, else Windows-1252. */
export function decodeText(bytes: Uint8Array): string {
  let text: string;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes);
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes);
  else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder('windows-1252').decode(bytes);
    }
  }
  return text.replace(/^﻿/, '');
}

const TAB = 4;

/** Tabs to the next multiple of four columns, so tabulated text keeps its look. */
function expandTabs(line: string): string {
  if (!line.includes('\t')) return line;
  let out = '';
  for (const ch of line) out += ch === '\t' ? ' '.repeat(TAB - (out.length % TAB)) : ch;
  return out;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Lays the text out in pages of wrapped lines. Form feed characters start a new page.
 * `progress` is called now and then so the busy label can follow.
 */
export async function textPdf(
  text: string,
  o: TextOptions,
  title: string,
  progress?: (text: string) => void,
): Promise<{ bytes: Uint8Array; pages: number; replaced: number }> {
  await loadFont();
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  let font: PDFFont;
  let canEncode: (c: string) => boolean = () => true;
  if (o.fixed) {
    font = await doc.embedFont(StandardFonts.Courier);
    const set = new Set(font.getCharacterSet());
    canEncode = (c) => set.has(c.codePointAt(0)!);
  } else {
    font = embedTextFont(doc).font;
  }
  const [W, H] = pageSizePt(o.size, o.landscape);
  const m = Math.max(0, o.margin) * MM;
  const maxWidth = Math.max(20, W - 2 * m);
  const lineHeight = o.fontSize * 1.35;
  const perPage = Math.max(1, Math.floor((H - 2 * m) / lineHeight));
  const cols = Math.max(1, Math.floor(maxWidth / (o.fontSize * 0.6)));

  // 1. split into display lines; null = start a new page here
  const lines: (string | null)[] = [];
  let replaced = 0;
  const paras = text.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < paras.length; i++) {
    if (i % 400 === 399) {
      progress?.(`Laying out the text… ${Math.round((100 * i) / paras.length)}%`);
      await tick();
    }
    const pieces = paras[i].split('\f');
    pieces.forEach((piece, k) => {
      if (k > 0) lines.push(null);
      let line = expandTabs(piece);
      if (o.fixed) {
        line = Array.from(line, (c) => (canEncode(c) ? c : (replaced++, '?'))).join('');
        if (!line) lines.push('');
        for (let at = 0; at < line.length; at += cols) lines.push(line.slice(at, at + cols));
      } else {
        // control characters other than the ones handled have no glyph
        line = line.replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '');
        lines.push(...layout(line, o.fontSize, maxWidth));
      }
    });
  }

  // 2. draw
  progress?.('Writing the pages…');
  const ink = rgb(0.1, 0.1, 0.1);
  let page = doc.addPage([W, H]);
  let row = 0;
  const newPage = () => {
    page = doc.addPage([W, H]);
    row = 0;
  };
  for (const ln of lines) {
    if (ln === null || row >= perPage) {
      newPage();
      if (ln === null) continue;
    }
    if (ln.trim()) {
      page.drawText(ln, { x: m, y: H - m - o.fontSize * 0.95 - row * lineHeight, size: o.fontSize, font, color: ink });
    }
    row++;
  }
  if (o.numbers) {
    const nSize = 9;
    const nFont = o.fixed ? font : embedTextFont(doc).font;
    doc.getPages().forEach((p, i) => {
      const label = String(i + 1);
      const w = nFont.widthOfTextAtSize(label, nSize);
      p.drawText(label, { x: (W - w) / 2, y: Math.max(8, m * 0.4), size: nSize, font: nFont, color: rgb(0.4, 0.4, 0.4) });
    });
  }
  return { bytes: await doc.save(), pages: doc.getPageCount(), replaced };
}

/* ---------- picture ---------- */

export interface ClipImage {
  bytes: Uint8Array;
  type: string;
}

/** The first image on the clipboard, or null when there is none. Throws when the clipboard cannot be read at all. */
export async function readClipboardImage(): Promise<ClipImage | null> {
  if (!navigator.clipboard?.read) throw new Error('This window cannot read the clipboard.');
  const items = await navigator.clipboard.read();
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith('image/'));
    if (type) {
      const blob = await item.getType(type);
      return { bytes: new Uint8Array(await blob.arrayBuffer()), type };
    }
  }
  return null;
}

export type ImagePage = 'a4' | 'letter' | 'image';

export const IMAGE_PAGES: { value: ImagePage; label: string }[] = [
  { value: 'a4', label: 'A4 page' },
  { value: 'letter', label: 'Letter page' },
  { value: 'image', label: 'Same size as the picture' },
];

/** One page holding the picture. Pixels are taken as 96 dpi; a picture is never enlarged, only shrunk to fit a page. */
export async function imagePdf(img: ClipImage, page: ImagePage, title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  let png = img.bytes;
  let type = img.type;
  if (type !== 'image/png' && type !== 'image/jpeg') {
    // webp, gif, bmp...: let the browser decode it and keep it lossless
    const bmp = await createImageBitmap(new Blob([img.bytes as BlobPart], { type }));
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext('2d')!.drawImage(bmp, 0, 0);
    png = await canvasToBytes(canvas, 'image/png');
    type = 'image/png';
  }
  const embedded = type === 'image/png' ? await doc.embedPng(png) : await doc.embedJpg(png);
  const natural = { w: embedded.width * 0.75, h: embedded.height * 0.75 };
  if (page === 'image') {
    const p = doc.addPage([natural.w, natural.h]);
    p.drawImage(embedded, { x: 0, y: 0, width: natural.w, height: natural.h });
  } else {
    // landscape pictures get a landscape page
    const [W, H] = pageSizePt(page, natural.w > natural.h);
    const m = 10 * MM;
    const k = Math.min(1, (W - 2 * m) / natural.w, (H - 2 * m) / natural.h);
    const w = natural.w * k;
    const h = natural.h * k;
    const p = doc.addPage([W, H]);
    p.drawImage(embedded, { x: (W - w) / 2, y: H - m - h, width: w, height: h });
  }
  return doc.save();
}
