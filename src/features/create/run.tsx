// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
import { ClipboardPaste, FilePlus, FileText } from 'lucide-react';
import type { Feature } from '../api';
import { Button, notify, openDialog, pickFiles, state, withBusy } from '../app';
import { BlankDialog, ClipboardDialog, TextDialog, type BlankOptions } from './Dialogs';
import { blankPdf, decodeText, imagePdf, readClipboardImage, textPdf, type ClipImage, type ImagePage, type TextOptions } from './ops';
import './create.css';

const TEXT_KIND = { description: 'Text file', extensions: ['txt', 'text', 'log', 'md', 'csv'], mime: 'text/plain' };

/** Opens new bytes as an unsaved document. Returns false when the user kept the current one instead. */
async function openNew(name: string, bytes: Uint8Array, unsaved: boolean): Promise<boolean> {
  await state().openDocs([{ name, bytes }], 'replace');
  const s = state();
  const opened = s.docName === name && !s.filePath;
  // something made from a file or the clipboard exists nowhere else yet: closing it should ask
  if (opened && unsaved) s.markDirty();
  return opened;
}

async function newBlank() {
  const o = await openDialog<BlankOptions>((close) => <BlankDialog close={close} />);
  if (!o) return;
  const bytes = await withBusy('Creating the document', () => blankPdf(o.size, o.landscape, o.pages));
  if (bytes && (await openNew('Untitled.pdf', bytes, false))) notify(o.pages === 1 ? 'Blank page created' : `${o.pages} blank pages created`);
}

async function fromTextFile() {
  const [file] = await pickFiles(TEXT_KIND, false);
  if (!file) return;
  const text = decodeText(file.bytes);
  if (!text.trim()) {
    notify('That text file is empty, so there is nothing to put on a page.', 'error');
    return;
  }
  const o = await openDialog<TextOptions>((close) => <TextDialog fileName={file.name} chars={text.length} close={close} />);
  if (!o) return;
  const base = file.name.replace(/\.[^.\\/]+$/, '') || 'Untitled';
  const made = await withBusy('Creating the PDF', (progress) => textPdf(text, o, base, progress));
  if (!made) return;
  if (await openNew(`${base}.pdf`, made.bytes, true)) {
    notify(
      `PDF created, ${made.pages} page${made.pages === 1 ? '' : 's'}` +
        (made.replaced ? `. ${made.replaced} character${made.replaced === 1 ? ' was' : 's were'} replaced with “?”` : ''),
    );
  }
}

async function fromClipboard() {
  let image: ClipImage | null;
  try {
    image = await readClipboardImage();
  } catch (e) {
    console.error(e);
    notify('Kagiz could not read the clipboard. Allow clipboard access if asked, then copy the image again and retry.', 'error');
    return;
  }
  if (!image) {
    notify('There is no image on the clipboard. Copy a picture or take a screenshot first (Win+Shift+S), then try again.', 'error');
    return;
  }
  const page = await openDialog<ImagePage>((close) => <ClipboardDialog image={image!} close={close} />);
  if (!page) return;
  const bytes = await withBusy('Creating the PDF', () => imagePdf(image!, page, 'Clipboard image'));
  if (bytes && (await openNew('Clipboard image.pdf', bytes, true))) notify('PDF created from the clipboard image');
}

/** Under the Open buttons on the start sheet, quietly. */
function NewBlankLink() {
  return (
    <div className="cr-start">
      <Button variant="quiet" icon={FilePlus} onClick={() => void newBlank()}>
        New blank document
      </Button>
    </div>
  );
}

const feature: Feature = {
  id: 'create',
  emptyState: NewBlankLink,
  commands: [
    {
      id: 'create.blank',
      title: 'New blank document',
      description: 'Start an empty document with the page size and number of pages you choose',
      group: 'file',
      icon: FilePlus,
      keywords: 'new create empty blank page',
      needsDoc: false,
      run: newBlank,
    },
    {
      id: 'create.text',
      title: 'Create PDF from a text file',
      description: 'Turn a .txt file into pages with wrapped lines and margins',
      group: 'file',
      icon: FileText,
      keywords: 'new create txt plain text convert',
      needsDoc: false,
      run: fromTextFile,
    },
    {
      id: 'create.clipboard',
      title: 'Create PDF from clipboard image',
      description: 'Make a one-page PDF from a picture or screenshot you copied',
      group: 'file',
      icon: ClipboardPaste,
      keywords: 'new create paste screenshot picture image',
      needsDoc: false,
      run: fromClipboard,
    },
  ],
};

export default feature;
