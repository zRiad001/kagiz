// A plain viewer for the text of a document, page by page: what OCR recognised, or what
// pdf.js finds in any PDF ("Show page text"). Copy all and Save as text file.
import { Button, Dialog, docBaseName, notify, openCurrentPdf, openDialog, saveFile, state, withBusy } from '../app';
import './ocr.css';

export interface PageText {
  /** zero-based page index */
  index: number;
  text: string;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** Everything as one text, with the same page markers Export as text uses. */
function asText(pages: PageText[]): string {
  return pages.map((p) => `--- Page ${p.index + 1} ---\n\n${p.text}`).join('\n\n') + '\n';
}

function TextViewer({ title, pages, recognised, close }: { title: string; pages: PageText[]; recognised: boolean; close: () => void }) {
  const withText = pages.filter((p) => p.text.trim());
  const words = withText.reduce((n, p) => n + p.text.split(/\s+/).filter(Boolean).length, 0);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asText(pages));
      notify('Text copied');
    } catch {
      notify('Could not copy the text. Select it in the list and press Ctrl+C instead.', 'error');
    }
  };
  const save = async () => {
    const saved = await saveFile({
      suggestedName: `${docBaseName()}.txt`,
      bytes: new TextEncoder().encode(asText(pages)),
      kind: { description: 'Text file', extensions: ['txt'], mime: 'text/plain' },
    });
    if (saved) notify('Text saved');
  };

  return (
    <Dialog
      title={title}
      onClose={close}
      onSubmit={withText.length ? () => void save() : undefined}
      submitLabel="Save as text file"
      cancelLabel="Close"
      width={620}
      footerStart={
        withText.length ? (
          <Button variant="quiet" onClick={() => void copy()}>
            Copy all
          </Button>
        ) : undefined
      }
    >
      {withText.length ? (
        <p className="ocr-view-sum">
          {recognised ? 'Recognised on ' : 'Found on '}
          {plural(withText.length, 'page', 'pages')}
          {!recognised && withText.length < pages.length ? ` of ${pages.length}` : ''}, {plural(words, 'word', 'words')}.
        </p>
      ) : (
        <p className="dialog-text">
          This PDF has no text, only pictures of pages (a scan, for example). Use Recognise text (OCR) to add text you can search, select
          and copy.
        </p>
      )}
      {withText.length > 0 && (
        <div className="ocr-view" tabIndex={0} aria-label="Text by page">
          {pages.map((p) => (
            <section key={p.index} className="ocr-view-page">
              <h3>Page {p.index + 1}</h3>
              {p.text.trim() ? <pre>{p.text}</pre> : <p className="ocr-view-empty">No text on this page</p>}
            </section>
          ))}
        </div>
      )}
    </Dialog>
  );
}

export function showTextViewer(opts: { title: string; pages: PageText[]; recognised: boolean }): Promise<void> {
  return openDialog<void>((close) => <TextViewer {...opts} close={() => close()} />).then(() => undefined);
}

/** "Show page text": the text pdf.js extracts from every page of the document as it is now (unsaved changes included). */
export async function showPageText() {
  const count = state().pages.length;
  const pages = await withBusy('Reading page text', async (progress) => {
    const { pageText } = await import('../export-text/text');
    const cur = await openCurrentPdf();
    try {
      const out: PageText[] = [];
      for (let i = 0; i < count; i++) {
        if (count > 3) progress(`Reading page ${i + 1} of ${count}`);
        out.push({ index: i, text: await pageText(cur.pdf, i) });
      }
      return out;
    } finally {
      cur.close();
    }
  });
  if (!pages) return;
  await showTextViewer({ title: 'Page text', pages, recognised: false });
}
