// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
import { useState } from 'react';
import { FileType } from 'lucide-react';
import type { Feature } from '../api';
import {
  Checkbox,
  Dialog,
  Field,
  docBaseName,
  notify,
  openDialog,
  parsePageRange,
  saveFile,
  state,
  withBusy,
  type FileKind,
} from '../app';
import { RangeField, selectedRangeText } from '../watermark/lib';

const WORD_KIND: FileKind = {
  description: 'Word document',
  extensions: ['docx'],
  mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

interface Options {
  range: string;
  pictures: boolean;
}

let last: Options = { range: '', pictures: true };

function WordDialog({ close }: { close: (o?: Options) => void }) {
  const count = state().pages.length;
  const [range, setRange] = useState(() => selectedRangeText());
  const [pictures, setPictures] = useState(last.pictures);
  const bad = parsePageRange(range, count) === null;
  return (
    <Dialog
      title="Export to Word"
      onClose={() => close()}
      onSubmit={() => close({ range, pictures })}
      submitLabel="Export to Word"
      submitDisabled={bad}
      width={480}
    >
      <p className="dialog-text">
        Creates an editable Word document from the text of this PDF: paragraphs, headings, bold and italic. The layout is simplified.
        Columns are put one after the other, and exact positions, tables and drawings are not kept.
      </p>
      <RangeField value={range} onChange={setRange} count={count} />
      <Checkbox
        checked={pictures}
        onChange={setPictures}
        label="Add pages without text as pictures"
        hint="Scanned pages have no text to export. Run Recognise text (OCR) first to make them editable."
      />
    </Dialog>
  );
}

async function exportWord(opts: Options) {
  const total = state().pages.length;
  const pages = parsePageRange(opts.range, total) ?? [];
  const result = await withBusy('Exporting to Word', async (progress) => (await import('./build')).buildDocx(pages, opts, progress));
  if (!result) return;
  const saved = await saveFile({ suggestedName: `${docBaseName()}.docx`, bytes: result.bytes, kind: WORD_KIND });
  if (!saved) return;
  const extra = result.pictures
    ? ` ${result.pictures} ${result.pictures === 1 ? 'page without text was' : 'pages without text were'} added as pictures.`
    : result.empty
      ? ` ${result.empty} ${result.empty === 1 ? 'page has' : 'pages have'} no text.`
      : '';
  notify(`Exported to Word.${extra}`);
}

const feature: Feature = {
  id: 'convert-word',
  commands: [
    {
      id: 'convert-word.export',
      title: 'Export to Word',
      description: 'Save the text as an editable Word document',
      group: 'convert',
      icon: FileType,
      keywords: 'docx word doc convert export editable office',
      run: async () => {
        const opts = await openDialog<Options>((close) => <WordDialog close={close} />);
        if (!opts) return;
        last = opts;
        await exportWord(opts);
      },
    },
  ],
};

export default feature;
