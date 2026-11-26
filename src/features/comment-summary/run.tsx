// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
// Export comments: a summary of every annotation (made here or already in the file),
// grouped by page, as a text file, a CSV for spreadsheets, or pages added to the PDF.
import { useEffect, useState } from 'react';
import { MessageSquareText } from 'lucide-react';
import type { Feature } from '../api';
import { Dialog, docBaseName, notify, openDialog, saveFile, Segmented, state, transformDocument } from '../app';
import { appendSummary, collectRows, headline, toCsv, toText, utf8Bom, type Row } from './collect';
import './comment-summary.css';

type Format = 'txt' | 'csv' | 'pdf';

const LABEL: Record<Format, string> = { txt: 'Save text file', csv: 'Save CSV file', pdf: 'Add summary pages' };
let lastFormat: Format = 'txt';

const PREVIEW_LINES = 12;

function ExportDialog({ rows, close }: { rows: Row[]; close: (f?: Format) => void }) {
  const [format, setFormat] = useState<Format>(lastFormat);
  const [preview, setPreview] = useState('');

  useEffect(() => {
    const all = (format === 'csv' ? toCsv(rows) : toText(rows)).split(/\r\n/);
    const more = all.length - PREVIEW_LINES;
    setPreview(all.slice(0, PREVIEW_LINES).join('\n') + (more > 1 ? `\n… ${more} more lines` : ''));
  }, [format, rows]);

  const hint =
    format === 'txt'
      ? 'Plain text, grouped by page. Opens in any editor.'
      : format === 'csv'
        ? 'One row per comment. Opens in Excel or any spreadsheet (UTF-8).'
        : `New pages are added after page ${state().pages.length}. Undo removes them again.`;

  return (
    <Dialog
      title="Export comments"
      onClose={() => close()}
      onSubmit={() => {
        lastFormat = format;
        close(format);
      }}
      submitLabel={LABEL[format]}
      width={540}
    >
      <p className="dialog-text">{headline(rows)} in this document.</p>
      <div className="cs-format">
        <Segmented
          label="Format"
          value={format}
          onChange={setFormat}
          options={[
            { value: 'txt', label: 'Text file' },
            { value: 'csv', label: 'Spreadsheet (CSV)' },
            { value: 'pdf', label: 'Pages in this PDF' },
          ]}
        />
        <span className="field-hint cs-hint">{hint}</span>
      </div>
      <pre className="cs-preview" aria-label="Preview of the first lines">
        {preview}
      </pre>
    </Dialog>
  );
}

async function run() {
  const rows = await collectRows();
  if (!rows.length) {
    notify('This document has no comments yet. Add notes, highlights or drawings first, then export them.');
    return;
  }
  const format = await openDialog<Format>((close) => <ExportDialog rows={rows} close={close} />);
  if (!format) return;
  const base = docBaseName();
  if (format === 'pdf') {
    let added = 0;
    const ok = await transformDocument('Adding summary pages', async (doc) => {
      added = await appendSummary(doc, rows, base);
    });
    if (ok) {
      notify(`Summary added on ${added} new ${added === 1 ? 'page' : 'pages'} at the end`);
      state().goTo(state().pages.length - added);
    }
    return;
  }
  const csv = format === 'csv';
  const saved = await saveFile({
    suggestedName: `${base} comments.${csv ? 'csv' : 'txt'}`,
    bytes: utf8Bom(csv ? toCsv(rows) : toText(rows, base)),
    kind: csv ? { description: 'CSV spreadsheet', extensions: ['csv'], mime: 'text/csv' } : { description: 'Text file', extensions: ['txt'], mime: 'text/plain' },
  });
  if (saved) notify(`Comments exported as a ${csv ? 'CSV file' : 'text file'}`);
}

const feature: Feature = {
  id: 'comment-summary',
  commands: [
    {
      id: 'comment-summary.export',
      title: 'Export comments',
      description: 'Save a list of every comment and markup, page by page',
      group: 'review',
      icon: MessageSquareText,
      keywords: 'summary summarize annotations notes highlights list csv text report',
      run,
    },
  ],
};

export default feature;
