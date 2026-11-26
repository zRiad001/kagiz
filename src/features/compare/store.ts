// State and actions of the comparison: run it, keep the result, save the report.
import { openPdf } from '../../engine/pdfjs';
import { PDF_KIND, docBaseName, notify, openCurrentPdf, pickFiles, saveFile, state, withBusy } from '../app';
import { diffPage, pageText, reportText, type Comparison } from './compare';
import { plural, useCompare } from './state';

export { hasCompare, markAsked, plural, useCompare } from './state';

/** Asks for a PDF and compares the open document with it. */
export async function compareWith() {
  const [file] = await pickFiles(PDF_KIND, false);
  if (file) await compareBytes(file);
}

/** Compares the open document with the given file and shows the result in the side panel. */
export async function compareBytes(file: { name: string; bytes: Uint8Array }) {
  const result = await withBusy('Comparing documents', async (progress) => {
    progress('Opening the other file');
    const other = await openPdf(file.bytes);
    const mine = await openCurrentPdf();
    try {
      const n = Math.max(other.numPages, mine.pdf.numPages);
      const pages = [];
      for (let i = 0; i < n; i++) {
        progress(`Comparing page ${i + 1} of ${n}`);
        const a = i < other.numPages ? await pageText(other, i) : null;
        const b = i < mine.pdf.numPages ? await pageText(mine.pdf, i) : null;
        if (a !== null && b !== null) pages.push(diffPage(i, a, b));
        else if (b !== null) pages.push({ ...diffPage(i, '', b), only: 'this' as const });
        else pages.push({ ...diffPage(i, a ?? '', ''), only: 'other' as const });
      }
      const c: Comparison = {
        otherName: file.name,
        thisName: state().docName ?? 'This document',
        thisPages: mine.pdf.numPages,
        otherPages: other.numPages,
        pages,
      };
      return c;
    } finally {
      mine.close();
      void other.loadingTask.destroy();
    }
  });
  if (!result) return;
  useCompare.setState({ result, swapped: false });
  state().setSidebar('compare');
  const changed = result.pages.filter((p) => p.inThis || p.inOther || p.only).length;
  notify(changed ? `Compared. ${plural(changed, 'page')} ${changed === 1 ? 'differs' : 'differ'}.` : 'Compared. The text is the same.');
}

export async function saveReport() {
  const c = useCompare.getState().result;
  if (!c) return;
  const bytes = new TextEncoder().encode(`﻿${reportText(c)}`);
  const ok = await saveFile({
    suggestedName: `${docBaseName()} - comparison.txt`,
    bytes,
    kind: { description: 'Text file', extensions: ['txt'], mime: 'text/plain' },
  });
  if (ok) notify('Report saved');
}

