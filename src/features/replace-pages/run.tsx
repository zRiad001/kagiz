// Replace pages: swap some pages of the open document for pages of another PDF.
import { useState } from 'react';
import {
  Button,
  Dialog,
  Field,
  PDF_KIND,
  TextInput,
  notify,
  openDialog,
  parsePageRange,
  pickFiles,
  state,
  targetPages,
  type PageRef,
} from '../app';
import { loadSource } from '../../doc';
import { pagesWord, toRangeText } from '../split/ranges';
import './replace-pages.css';

interface Replacement {
  name: string;
  /** every page of the replacement file as a page reference */
  refs: PageRef[];
}

/** Loads a PDF as a source of pages that can be put into the open document. */
export async function openReplacement(name: string, bytes: Uint8Array): Promise<Replacement> {
  return { name, refs: await loadSource(name, bytes) };
}

/**
 * Replaces the pages at `replace` (zero-based indexes of the open document) with the
 * pages `use` of the replacement. The new pages take the place of the first replaced
 * page. One undo step. Returns the number of pages that were put in.
 */
export function replacePages(source: Replacement, replace: number[], use: number[]): number {
  const s = state();
  const gone = new Set(replace);
  const first = Math.min(...replace);
  const chosen = use.map((i) => source.refs[i]);
  const next = [...s.pages.slice(0, first), ...chosen, ...s.pages.slice(first).filter((_, i) => !gone.has(first + i))];
  s.editPages(next);
  state().select(
    chosen.map((p) => p.key),
    chosen[0]?.key ?? null,
  );
  return chosen.length;
}

let lastUse = '';

function ReplaceDialog({ first, close }: { first: Replacement; close: (r?: { source: Replacement; replace: number[]; use: number[] }) => void }) {
  const s = state();
  const [source, setSource] = useState(first);
  const [target, setTarget] = useState(() => {
    const sel = s.selected.length ? targetPages() : [Math.min(s.current, s.pages.length - 1)];
    return toRangeText(sel);
  });
  const [use, setUse] = useState(lastUse);
  const replace = target.trim() ? parsePageRange(target, s.pages.length) : null;
  const usePages = parsePageRange(use, source.refs.length);
  const ok = !!replace && replace.length > 0 && !!usePages && usePages.length > 0;

  const choose = async () => {
    const f = (await pickFiles(PDF_KIND, false))[0];
    if (!f) return;
    try {
      setSource(await openReplacement(f.name, f.bytes));
      setUse('');
    } catch {
      notify(`${f.name} could not be opened.`, 'error');
    }
  };

  return (
    <Dialog
      title="Replace pages"
      submitLabel="Replace pages"
      submitDisabled={!ok}
      onClose={() => close()}
      onSubmit={() => {
        lastUse = use;
        if (ok) close({ source, replace: replace!, use: usePages! });
      }}
      footerStart={<Button onClick={() => void choose()}>Choose another file</Button>}
    >
      <Field label="Replace pages" hint={replace ? `${pagesWord(replace.length)} of ${s.pages.length} in this document` : `Pages go from 1 to ${s.pages.length}, for example 1-3, 5, 8-`}>
        <TextInput value={target} onChange={setTarget} placeholder="e.g. 1-3, 5, 8-" invalid={!replace} autoFocus />
      </Field>
      <Field label="With pages of" hint={`${source.refs.length} ${source.refs.length === 1 ? 'page' : 'pages'}`}>
        <span className="rp-file" title={source.name}>
          {source.name}
        </span>
      </Field>
      <Field label="Use pages" hint={usePages ? (use.trim() ? `${pagesWord(usePages.length)} from ${source.name}` : 'Empty means all pages') : `Pages go from 1 to ${source.refs.length}, for example 1-3, 5, 8-`}>
        <TextInput value={use} onChange={setUse} placeholder="e.g. 1-3, 5, 8-" invalid={!usePages} />
      </Field>
      {ok && (
        <p className="rp-sum">
          {pagesWord(replace!.length)} will be replaced by {pagesWord(usePages!.length)}. Marks you drew on the replaced pages are removed. You can undo this.
        </p>
      )}
    </Dialog>
  );
}

export async function replacePagesCommand() {
  if (!state().pages.length) return;
  const f = (await pickFiles(PDF_KIND, false))[0];
  if (!f) return;
  let first: Replacement;
  try {
    first = await openReplacement(f.name, f.bytes);
  } catch {
    notify(`${f.name} could not be opened.`, 'error');
    return;
  }
  const r = await openDialog<{ source: Replacement; replace: number[]; use: number[] }>((close) => <ReplaceDialog first={first} close={close} />);
  if (!r) return;
  const n = replacePages(r.source, r.replace, r.use);
  notify(`${pagesWord(r.replace.length)} replaced by ${pagesWord(n)}`);
}
