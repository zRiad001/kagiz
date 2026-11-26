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
function worker() {
  if (!shared || shared.destroyed) shared = new pdfjs.PDFWorker();
  return shared;
}

/**
 * Opens a PDF for display. A protected file asks for its password in a dialog
 * (again after a wrong one); `password` is the one that worked, or null.
 */
export async function openPdfAsking(bytes: Uint8Array, fileName = 'This document'): Promise<{ pdf: PDFDocumentProxy; password: string | null }> {
  // pdf.js takes ownership of the buffer it is given, so hand it a copy: the original is needed for saving.
  const task = pdfjs.getDocument({
    data: bytes.slice(),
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
