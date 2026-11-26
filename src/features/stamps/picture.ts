// Pictures for image annotations: whatever the user picks or pastes is turned into a
// PNG or JPEG the PDF writer can embed as it is (upright, sensible pixel size, PNG
// transparency kept), plus the size it is placed at by default.
import type { StampImage } from '../../annot';
import { jpegInfo } from '../../engine/annotWrite';

export interface Picture {
  image: StampImage;
  /** pixel size of `image` */
  width: number;
  height: number;
}

/** Largest side, in pixels, a placed picture keeps. Larger photos are scaled down. */
const MAX_SIDE = 2400;

export const IMAGE_KIND = { description: 'Image', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] };

function sniff(b: Uint8Array): 'png' | 'jpeg' | 'other' {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  return 'other';
}

/** EXIF orientation of a JPEG (1 = upright), read from its APP1 segment. */
function jpegOrientation(b: Uint8Array): number {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let pos = 2;
  while (pos + 4 < b.length) {
    const marker = dv.getUint16(pos);
    const len = dv.getUint16(pos + 2);
    if (marker === 0xffe1 && dv.getUint32(pos + 4) === 0x45786966) {
      const tiff = pos + 10;
      const little = dv.getUint16(tiff) === 0x4949;
      const ifd = tiff + dv.getUint32(tiff + 4, little);
      const count = dv.getUint16(ifd, little);
      for (let i = 0; i < count; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 10 > b.length) break;
        if (dv.getUint16(e, little) === 0x0112) return dv.getUint16(e + 8, little);
      }
      return 1;
    }
    if (marker === 0xffda || (marker & 0xff00) !== 0xff00) break;
    pos += 2 + len;
  }
  return 1;
}

/** A PNG the writer can read as it is: not interlaced. */
function pngPlain(b: Uint8Array) {
  return b.length > 33 && b[28] === 0;
}

export function canvasBlob(canvas: HTMLCanvasElement, type: 'image/png' | 'image/jpeg', quality = 0.92): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(async (blob) => (blob ? resolve(new Uint8Array(await blob.arrayBuffer())) : reject(new Error('The image could not be encoded.'))), type, quality),
  );
}

/** True when any pixel of the canvas is not fully opaque. */
function hasAlpha(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const d = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) return true;
  return false;
}

/**
 * Prepares picked or pasted image bytes for placing. JPEG and PNG files that need no
 * change are kept byte for byte; everything else (rotated phone photos, CMYK JPEG,
 * GIF, WebP, very large images) is redrawn once.
 */
export async function loadPicture(bytes: Uint8Array): Promise<Picture> {
  const kind = sniff(bytes);
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(new Blob([bytes as BlobPart]));
  } catch {
    throw new Error('This file is not an image that can be placed. Use a PNG or JPG file.');
  }
  const { width, height } = bmp;
  const small = width <= MAX_SIDE && height <= MAX_SIDE;
  try {
    if (small && kind === 'jpeg') {
      const info = jpegInfo(bytes);
      if ((info.channels === 1 || info.channels === 3) && info.bpc === 8 && info.width === width && info.height === height && jpegOrientation(bytes) === 1) {
        return { image: { bytes, type: 'jpeg' }, width, height };
      }
    }
    if (small && kind === 'png' && pngPlain(bytes)) return { image: { bytes, type: 'png' }, width, height };
  } catch {
    /* unusual header: redraw it below */
  }
  const k = Math.min(1, MAX_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * k));
  const h = Math.max(1, Math.round(height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const alpha = kind !== 'jpeg' && hasAlpha(ctx, w, h);
  const type = alpha || kind === 'png' ? 'png' : 'jpeg';
  return { image: { bytes: await canvasBlob(canvas, type === 'png' ? 'image/png' : 'image/jpeg'), type }, width: w, height: h };
}

/**
 * Default placed size in points: the picture at 96 dpi, scaled down so that its
 * larger side is at most `max` points.
 */
export function placedSize(p: { width: number; height: number }, max = 240): [number, number] {
  let w = p.width * 0.75;
  let h = p.height * 0.75;
  const k = Math.min(1, max / Math.max(w, h));
  w *= k;
  h *= k;
  return [Math.max(8, w), Math.max(8, h)];
}

/* ---------- storing pictures as text (localStorage) ---------- */

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Reads a list from localStorage; [] when it is missing or unreadable. */
export function readList<T>(key: string): T[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Writes a list to localStorage. False when there is no room. */
export function writeList<T>(key: string, list: T[]): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}
