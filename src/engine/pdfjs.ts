import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { promptDialog } from '../ui/kit';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// Absolute, because pdf.js fetches these from inside its worker.
const ASSETS = new URL(`${import.meta.env.BASE_URL}pdfjs/`, document.baseURI).href;

export class PasswordCancelled extends Error {}

// One pdf.js worker thread for everything this window opens: the document, every
// earlier version kept for undo, previews and exports. pdf.js would otherwise start
// a worker (tens of megabytes) per opened file.
let shared: InstanceType<typeof pdfjs.PDFWorker> | null = null;
/**
 * Lets pdf.js read the file piece by piece out of the bytes the app already holds.
 * Handing it `data` instead gives its worker a second full copy of the file up front;
 * this way the worker only ever holds the parts it has actually needed.
 */
class FromBytes extends pdfjs.PDFDataRangeTransport {
  #bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    super(bytes.length, null);
    this.#bytes = bytes;
  }
  requestDataRange(begin: number, end: number) {
    // always a copy: pdf.js may hand the chunk's buffer over to its worker, and that must never be ours
    const chunk = this.#bytes.slice(begin, end);
    queueMicrotask(() => this.onDataRange(begin, chunk));
  }
  abort() {}
}

function worker() {
  if (!shared || shared.destroyed) shared = new pdfjs.PDFWorker();
  return shared;
}

/**
 * Opens a PDF for display. A protected file asks for its password in a dialog
 * (again after a wrong one); `password` is the one that worked, or null.
 */
export async function openPdfAsking(bytes: Uint8Array, fileName = 'This document'): Promise<{ pdf: PDFDocumentProxy; password: string | null }> {
  const task = pdfjs.getDocument({
    range: new FromBytes(bytes),
    disableAutoFetch: true,
    disableStream: true,
    rangeChunkSize: 262144,
    worker: worker(),
    cMapUrl: `${ASSETS}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    wasmUrl: `${ASSETS}wasm/`,
    iccUrl: `${ASSETS}iccs/`,
  });
  let cancelled = false;
  let used: string | null = null;
  task.onPassword = (update: (pw: string) => void, reason: number) => {
    const again = reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD;
    void promptDialog({
      title: again ? 'That password did not work' : 'Password needed',
      label: 'Password',
      hint: again ? `Check it and try again. ${fileName} stays locked without it.` : `${fileName} is protected. Enter the password to open it.`,
      action: 'Open',
      password: true,
    }).then((pw) => {
      if (pw === null) {
        cancelled = true;
        void task.destroy();
      } else {
        used = pw;
        update(pw);
      }
    });
  };
  try {
    return { pdf: await task.promise, password: used };
  } catch (e) {
    if (cancelled) throw new PasswordCancelled();
    throw e;
  }
}

/** Opens a PDF for display (see openPdfAsking when the password matters). */
export async function openPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  return (await openPdfAsking(bytes)).pdf;
}

export const { TextLayer } = pdfjs;
