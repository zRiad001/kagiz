// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
// Export text: the text of the document (or some pages of it) as a plain .txt file.
import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Feature } from '../api';
import {
  Checkbox,
  Dialog,
  Field,
  docBaseName,
  notify,
  openCurrentPdf,
  openDialog,
  parsePageRange,
  saveFile,
  state,
  targetPages,
  withBusy,
} from '../app';
import { toRangeText } from '../split/ranges';
import { RangeField } from '../watermark/lib';
import { pageText } from './text';
import './export-text.css';

export { pageText };

/** The text of several pages joined into one file's worth of text. */
export async function documentText(
  pdf: PDFDocumentProxy,
  pages: number[],
  marks: boolean,
  progress?: (text: string) => void,
): Promise<string> {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    progress?.(`Page ${i + 1} of ${pages.length}`);
    const text = await pageText(pdf, pages[i]);
    parts.push(marks ? `--- Page ${pages[i] + 1} ---\n\n${text}` : text);
  }
  return parts.join('\n\n') + '\n';
}

let last: { marks?: boolean } = {};

function TextDialog({ pdf, count, initialRange, close }: { pdf: PDFDocumentProxy; count: number; initialRange: string; close: (r?: { pages: number[]; marks: boolean }) => void }) {
  const [range, setRange] = useState(initialRange);
  const [marks, setMarks] = useState(last.marks ?? true);
  const [preview, setPreview] = useState<string | null>(null);
  const pages = parsePageRange(range, count);
  const firstPage = pages?.[0];

  useEffect(() => {
    if (firstPage === undefined) return;
    let stale = false;
    pageText(pdf, firstPage)
      .then((t) => !stale && setPreview(t))
      .catch(() => !stale && setPreview(''));
    return () => {
      stale = true;
    };
  }, [pdf, firstPage]);

  return (
    <Dialog
      title="Export text"
      submitLabel="Export text"
      submitDisabled={!pages || !pages.length}
      onClose={() => close()}
      onSubmit={() => {
        last = { marks };
        if (pages) close({ pages, marks });
      }}
    >
      <RangeField value={range} onChange={setRange} count={count} />
      <Checkbox checked={marks} onChange={setMarks} label="Mark where each page starts" hint="Adds a line such as --- Page 3 --- before each page." />
      <div className="group">
        <span className="group-title">{firstPage !== undefined ? `Start of page ${firstPage + 1}` : 'Preview'}</span>
        <pre className="et-preview" aria-label="Text preview">
          {preview === null ? 'Reading…' : preview.trim() ? preview.slice(0, 700) : 'No text on this page. A scanned page is a picture and has no text to export.'}
        </pre>
      </div>
    </Dialog>
  );
}

const feature: Feature = {
  id: 'export-text',
  commands: [
    {
      id: 'export-text.run',
      title: 'Export text',
      description: 'Save the words of the document as a plain text file',
      group: 'convert',
      icon: FileText,
      keywords: 'txt plain text extract copy words convert',
      run: async () => {
        const s = state();
        if (!s.pages.length) return;
        const sel = s.selected.length ? toRangeText(targetPages()) : '';
        const cur = await openCurrentPdf();
        try {
          const r = await openDialog<{ pages: number[]; marks: boolean }>((close) => (
            <TextDialog pdf={cur.pdf} count={s.pages.length} initialRange={sel} close={close} />
          ));
          if (!r) return;
          const text = await withBusy('Exporting text', (progress) => documentText(cur.pdf, r.pages, r.marks, progress));
          if (text === undefined) return;
          if (!text.replace(/--- Page \d+ ---/g, '').trim()) {
            notify('These pages have no text to export. They may be scanned images.', 'error');
            return;
          }
          const saved = await saveFile({
            suggestedName: `${docBaseName()}.txt`,
            bytes: new TextEncoder().encode(text),
            kind: { description: 'Text file', extensions: ['txt'], mime: 'text/plain' },
          });
          if (saved) notify('Text exported');
        } finally {
          cur.close();
        }
      },
    },
  ],
};

export default feature;
