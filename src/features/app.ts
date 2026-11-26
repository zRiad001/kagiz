// What a feature may call. Import from here instead of reaching into the store
// or the engine directly: these helpers handle busy state, errors and undo for you.
import { PDFDocument } from '@cantoo/pdf-lib';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { getSource, pageSize, type PageRef } from '../doc';
import { buildPdf } from '../engine/export';
import { openPdf } from '../engine/pdfjs';

export { openPdf } from '../engine/pdfjs';
import { useStore } from '../store';

export { PDFDocument };
export { useStore } from '../store';
export { getSource, pageSize, describeSize, freshKey } from '../doc';
export type { PageRef, Source, Rot } from '../doc';
export { PDF_KIND, pickFiles, saveFile, saveFiles, openExternal } from '../platform';
export type { FileKind, PickedFile } from '../platform';
export {
  Button,
  IconButton,
  Field,
  TextInput,
  NumberInput,
  Select,
  Checkbox,
  Segmented,
  Slider,
  Swatches,
  Dialog,
  openDialog,
  confirmDialog,
  promptDialog,
  openMenu,
  parsePageRange,
} from '../ui/kit';
export type { MenuItem } from '../ui/kit';

/** Points per millimetre. */
export const MM = 72 / 25.4;

export const state = () => useStore.getState();

export const notify = (text: string, kind: 'info' | 'error' = 'info') => useStore.getState().notify(text, kind);

/** File name of the open document without ".pdf" ("document" when unnamed). */
export const docBaseName = () => (useStore.getState().docName ?? 'document').replace(/\.pdf$/i, '');

/**
 * Runs a long task with the busy indicator on. `progress('Page 3 of 20')` updates
 * the text. Errors are logged and shown as a toast; the result is then undefined.
 */
export async function withBusy<T>(label: string, task: (progress: (text: string) => void) => Promise<T>): Promise<T | undefined> {
  const s = useStore.getState();
  if (s.busy) return undefined;
  s.setBusy(label);
  try {
    return await task((text) => useStore.getState().setBusy(text));
  } catch (e) {
    console.error(e);
    useStore.getState().notify(`${label} failed. ${(e as Error)?.message ?? ''}`.trim(), 'error');
    return undefined;
  } finally {
    useStore.getState().setBusy(null);
  }
}

/** The document exactly as Save would write it (page changes and annotations included), without encryption. */
export async function currentPdfBytes(): Promise<Uint8Array> {
  const s = useStore.getState();
  return buildPdf(s.pages, s.annots);
}

/** Zero-based indexes of the pages selected in the organiser; all pages when none is selected. */
export function targetPages(): number[] {
  const s = useStore.getState();
  const sel = new Set(s.selected);
  const idx = s.pages.map((p, i) => (sel.has(p.key) ? i : -1)).filter((i) => i >= 0);
  return idx.length ? idx : s.pages.map((_, i) => i);
}

/**
 * The standard way to change the document's content: loads the current document
 * into pdf-lib, lets `edit` modify it, and swaps the result in as ONE undo step.
 * Returns false when it failed (the user has already been told).
 *
 *   await transformDocument('Adding watermark', async (doc) => { ...pdf-lib calls... });
 */
export async function transformDocument(
  label: string,
  edit: (doc: PDFDocument, progress: (text: string) => void) => void | Promise<void>,
): Promise<boolean> {
  const done = await withBusy(label, async (progress) => {
    const doc = await PDFDocument.load(await currentPdfBytes(), { ignoreEncryption: true, updateMetadata: false });
    await edit(doc, progress);
    await useStore.getState().replaceDocument(await doc.save());
    return true;
  });
  return done === true;
}

/** pdf.js handle of one page of the open document (as it is in its source file). */
export function pageProxy(index: number): Promise<PDFPageProxy> {
  const p = useStore.getState().pages[index];
  return getSource(p.srcId).pdf.getPage(p.index + 1);
}

/**
 * Draws one page into a new canvas. `pxPerPt` 1 = 72 dpi, 2 = 144 dpi, 300/72 = print quality.
 * The user's page rotation is applied. Annotations made in this session and not yet
 * saved are NOT drawn: when they matter, rasterise `openCurrentPdf()` instead.
 */
export async function renderPage(page: PageRef, pxPerPt: number): Promise<HTMLCanvasElement> {
  const proxy = await getSource(page.srcId).pdf.getPage(page.index + 1);
  return renderProxy(proxy, pxPerPt, (proxy.rotate + page.rot) % 360);
}

export async function renderProxy(proxy: PDFPageProxy, pxPerPt: number, rotation = proxy.rotate): Promise<HTMLCanvasElement> {
  const viewport = proxy.getViewport({ scale: pxPerPt, rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext('2d', { alpha: false })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await proxy.render({ canvas, canvasContext: ctx, viewport }).promise;
  return canvas;
}

/**
 * Opens the current document (with everything unsaved baked in) as a temporary
 * pdf.js document, for rasterising or text extraction. Always call `close()`.
 */
export async function openCurrentPdf(): Promise<{ pdf: PDFDocumentProxy; bytes: Uint8Array; close: () => void }> {
  const bytes = await currentPdfBytes();
  const pdf = await openPdf(bytes);
  return { pdf, bytes, close: () => void pdf.loadingTask.destroy() };
}

export function canvasToBytes(canvas: HTMLCanvasElement, type: 'image/png' | 'image/jpeg', quality = 0.92): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      async (blob) => (blob ? resolve(new Uint8Array(await blob.arrayBuffer())) : reject(new Error('could not encode image'))),
      type,
      quality,
    ),
  );
}

/** Width and height of a page in points as the user sees it (rotation applied). */
export const viewSize = (p: PageRef) => pageSize(p);
