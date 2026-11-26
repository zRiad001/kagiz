// Builds the new pages that Insert blank page, Insert images and Combine files put into a document.
// Pure helpers: no dialogs and no store access, so they can be tested with plain bytes.
import { PDFDocument } from '@cantoo/pdf-lib';

const MM = 72 / 25.4;

export interface PaperSize {
  id: string;
  label: string;
  /** portrait size in points */
  w: number;
  h: number;
}

export const PAPERS: PaperSize[] = [
  { id: 'a4', label: 'A4 (210 × 297 mm)', w: 210 * MM, h: 297 * MM },
  { id: 'a3', label: 'A3 (297 × 420 mm)', w: 297 * MM, h: 420 * MM },
  { id: 'a5', label: 'A5 (148 × 210 mm)', w: 148 * MM, h: 210 * MM },
  { id: 'letter', label: 'Letter (216 × 279 mm)', w: 215.9 * MM, h: 279.4 * MM },
  { id: 'legal', label: 'Legal (216 × 356 mm)', w: 215.9 * MM, h: 355.6 * MM },
];

/** A document of `count` empty pages of the given size in points. */
export async function blankPdf(w: number, h: number, count: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage([w, h]);
  return doc.save();
}

/* ---------- images ---------- */

export interface PreparedImage {
  name: string;
  bytes: Uint8Array;
  type: 'png' | 'jpg';
  /** pixels, after the camera rotation (EXIF) has been applied */
  w: number;
  h: number;
}

const sniff = (b: Uint8Array): 'png' | 'jpg' | 'other' =>
  b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'png' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : 'other';

/** EXIF orientation of a JPEG (1 = upright, 3/6/8 = turned by the camera); 1 when absent. */
export function exifOrientation(b: Uint8Array): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 2;
  while (p + 4 < b.length && b[p] === 0xff) {
    const marker = b[p + 1];
    const len = v.getUint16(p + 2);
    if (marker === 0xe1 && b[p + 4] === 0x45 && b[p + 5] === 0x78) {
      const t = p + 10; // start of the TIFF header
      const little = b[t] === 0x49;
      const ifd = t + v.getUint32(t + 4, little);
      const n = v.getUint16(ifd, little);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (v.getUint16(e, little) === 0x0112) return v.getUint16(e + 8, little);
      }
      return 1;
    }
    if (marker === 0xda) break;
    p += 2 + len;
  }
  return 1;
}

/**
 * Makes an image file ready for pdf-lib: PNG and JPEG are used as they are (a JPEG that the
 * camera stored sideways is turned upright first); every other format the browser can read
 * is converted to PNG. Throws when the file is not an image.
 */
export async function prepareImage(name: string, bytes: Uint8Array): Promise<PreparedImage> {
  const kind = sniff(bytes);
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
  try {
    const w = bitmap.width;
    const h = bitmap.height;
    if (kind === 'png' || (kind === 'jpg' && exifOrientation(bytes) <= 1)) return { name, bytes, type: kind, w, h };
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    if (kind === 'jpg') {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(bitmap, 0, 0);
    const type = kind === 'jpg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, 0.92));
    if (!blob) throw new Error('could not convert the image');
    canvas.width = 0;
    return { name, bytes: new Uint8Array(await blob.arrayBuffer()), type: kind === 'jpg' ? 'jpg' : 'png', w, h };
  } finally {
    bitmap.close();
  }
}

export type ImageFit = 'a4' | 'image';

/** Page size in points for an image: A4 with margins around it, or exactly the image (at 96 dpi). */
export function imagePageSize(img: { w: number; h: number }, fit: ImageFit): { w: number; h: number; margin: number } {
  if (fit === 'image') return { w: (img.w * 72) / 96, h: (img.h * 72) / 96, margin: 0 };
  const landscape = img.w > img.h;
  return { w: (landscape ? 297 : 210) * MM, h: (landscape ? 210 : 297) * MM, margin: 10 * MM };
}

/** Adds one page per image to `doc` (at the end). */
export async function addImagePages(doc: PDFDocument, images: PreparedImage[], fit: ImageFit): Promise<void> {
  for (const img of images) {
    const emb = img.type === 'png' ? await doc.embedPng(img.bytes) : await doc.embedJpg(img.bytes);
    const size = imagePageSize(img, fit);
    const page = doc.addPage([size.w, size.h]);
    const room = { w: size.w - 2 * size.margin, h: size.h - 2 * size.margin };
    const k = Math.min(room.w / img.w, room.h / img.h);
    const dw = img.w * k;
    const dh = img.h * k;
    page.drawImage(emb, { x: (size.w - dw) / 2, y: (size.h - dh) / 2, width: dw, height: dh });
  }
}

export async function imagesToPdf(images: PreparedImage[], fit: ImageFit): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  await addImagePages(doc, images, fit);
  return doc.save();
}

export const IMAGE_KIND = {
  description: 'Images',
  extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'],
  mime: 'image/*',
};
export const IMAGE_OR_PDF_KIND = {
  description: 'PDF documents and images',
  extensions: ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'],
  mime: 'application/pdf',
};
