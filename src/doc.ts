// Document model: a "document" in the app is a list of page references into source files.
// Deleting, rotating, reordering or inserting pages only edits this list;
// the source bytes are left untouched until the moment of saving.
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { openPdfAsking } from './engine/pdfjs';
import { unlockPdf } from './engine/unlock';

export type Rot = 0 | 90 | 180 | 270;

export interface Source {
  id: string;
  name: string;
  /** always unencrypted: a protected file is unlocked once, when it is opened */
  bytes: Uint8Array;
  pdf: PDFDocumentProxy;
  /** the password this file was opened with, when it was protected */
  password?: string;
}

export interface PageRef {
  key: string;
  srcId: string;
  /** page index inside the source file (0-based) */
  index: number;
  /** extra rotation added by the user */
  rot: Rot;
  /** size in points (1/72 inch), with the file's own page rotation applied */
  w: number;
  h: number;
}

const sources = new Map<string, Source>();
let seq = 0;

export const getSource = (id: string): Source => {
  const s = sources.get(id);
  if (!s) throw new Error(`source ${id} not loaded`);
  return s;
};

let keySeq = 0;
/** A new unique page key, for page references made outside loadSource (duplicates). */
export const freshKey = () => `k${++keySeq}`;

export const pageSize = (p: PageRef): [number, number] =>
  p.rot % 180 === 0 ? [p.w, p.h] : [p.h, p.w];

export async function loadSource(name: string, bytes: Uint8Array): Promise<PageRef[]> {
  const { pdf, password } = await openPdfAsking(bytes, name);
  if (password !== null) {
    try {
      bytes = await unlockPdf(bytes, password);
    } catch (e) {
      // Still readable through pdf.js; editing it would damage the file, so say so.
      console.error('could not unlock for editing', e);
      void pdf.loadingTask.destroy();
      throw new Error('This protected file could not be unlocked for editing.');
    }
  }
  const id = `s${++seq}`;
  sources.set(id, { id, name, bytes, pdf, ...(password !== null ? { password } : {}) });
  const refs: PageRef[] = [];
  for (let i = 0; i < pdf.numPages; i++) {
    const page = await pdf.getPage(i + 1);
    const vp = page.getViewport({ scale: 1 });
    refs.push({ key: `${id}p${i}`, srcId: id, index: i, rot: 0, w: vp.width, h: vp.height });
  }
  return refs;
}

const dropListeners: ((id: string) => void)[] = [];
/** Called with the id of every source that is unloaded (drop caches that were keyed by it). */
export const onSourceDropped = (cb: (id: string) => void) => void dropListeners.push(cb);

export function dropSourcesExcept(keep: Set<string>) {
  for (const [id, s] of sources) {
    if (!keep.has(id)) {
      void s.pdf.loadingTask.destroy();
      sources.delete(id);
      for (const cb of dropListeners) cb(id);
    }
  }
}

let tidyTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Asks pdf.js, a few seconds after the last page left the screen, to drop what it cached
 * while drawing (decoded images, parsed pages). Called whenever a page is unmounted; a
 * burst of calls while scrolling collapses into one clean-up once things are quiet.
 */
export function tidySoon() {
  clearTimeout(tidyTimer);
  tidyTimer = setTimeout(() => {
    for (const s of sources.values()) void s.pdf.cleanup(true).catch(() => {});
  }, 6000);
}

/** Bytes held by one loaded source (0 when it is gone). */
export const sourceSize = (id: string): number => sources.get(id)?.bytes.length ?? 0;

const MM = 72 / 25.4;
const FORMATS: [string, number, number][] = [
  ['A3', 297, 420],
  ['A4', 210, 297],
  ['A5', 148, 210],
  ['Letter', 215.9, 279.4],
  ['Legal', 215.9, 355.6],
];

/** "210 × 297 mm" plus the format name when it matches one */
export function describeSize(p: PageRef): { mm: string; format: string | null } {
  const [w, h] = pageSize(p);
  const wm = w / MM;
  const hm = h / MM;
  const short = Math.min(wm, hm);
  const long = Math.max(wm, hm);
  const hit = FORMATS.find(([, a, b]) => Math.abs(a - short) < 2 && Math.abs(b - long) < 2);
  return { mm: `${Math.round(wm)} × ${Math.round(hm)} mm`, format: hit ? hit[0] : null };
}
