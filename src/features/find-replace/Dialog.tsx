import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, Checkbox, Dialog, Field, parsePageRange, TextInput, useStore } from '../app';
import { pageList, readIndex, summarise, type Index, type Summary } from './run';
import type { FindOptions } from './engine';
import './find-replace.css';

export interface FrChoice {
  how: 'all' | 'step';
  o: FindOptions;
  replacement: string;
  pages: number[];
  index: Index;
  unreadable: [number, number][];
}

/** Remembered for the session. */
const last = { find: '', replacement: '', matchCase: false, wholeWords: false, range: '' };

export function FindReplaceDialog({ close, initial }: { close: (c?: FrChoice) => void; initial?: string }) {
  const count = useStore((s) => s.pages.length);
  const [find, setFind] = useState(initial || last.find);
  const [replacement, setReplacement] = useState(last.replacement);
  const [matchCase, setMatchCase] = useState(last.matchCase);
  const [wholeWords, setWholeWords] = useState(last.wholeWords);
  const [range, setRange] = useState(last.range);
  const [index, setIndex] = useState<Index | null>(null);
  const [failedToRead, setFailedToRead] = useState(false);
  const [sum, setSum] = useState<Summary | null>(null);

  const pages = useMemo(() => parsePageRange(range, count), [range, count]);
  const o: FindOptions = useMemo(() => ({ find, matchCase, wholeWords }), [find, matchCase, wholeWords]);

  useEffect(() => {
    let live = true;
    readIndex()
      .then((i) => live && setIndex(i))
      .catch((e) => {
        console.error(e);
        if (live) setFailedToRead(true);
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!index || !pages || !find) {
      setSum(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      summarise(index, pages, o, replacement).then((s) => live && setSum(s));
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [index, pages, o, replacement, find]);

  const total = sum ? sum.matches.length + sum.unreadable.reduce((n, [, c]) => n + c, 0) : 0;
  const notExact = sum ? sum.why.size + sum.unreadable.reduce((n, [, c]) => n + c, 0) : 0;
  const exact = total - notExact;
  const ready = !!index && !!sum && !!pages && !!find;

  const choose = (how: 'all' | 'step') => {
    if (!index || !pages || !sum) return;
    Object.assign(last, { find, replacement, matchCase, wholeWords, range });
    close({ how, o, replacement, pages, index, unreadable: sum.unreadable });
  };

  let status: ReactNode;
  if (failedToRead) status = 'The text of this document could not be read.';
  else if (!index) status = 'Reading the text…';
  else if (!find) status = 'Type the text to look for.';
  else if (!pages) status = 'Check the page range.';
  else if (!sum) status = 'Counting…';
  else if (!total) status = 'No matches in these pages.';
  else {
    const onPages = new Set([...sum.matches.map((m) => m.pageIndex), ...sum.unreadable.map(([p]) => p)]).size;
    const badPages = [...new Set([...sum.matches.filter((m) => sum.why.has(m.id)).map((m) => m.pageIndex), ...sum.unreadable.map(([p]) => p)])];
    status = (
      <>
        <strong>
          {total} {total === 1 ? 'match' : 'matches'}
        </strong>{' '}
        on {onPages} {onPages === 1 ? 'page' : 'pages'}.
        {notExact > 0 && (
          <>
            {' '}
            {notExact === total ? (total === 1 ? 'It' : 'None of them') : notExact} cannot be changed exactly and will be left as {notExact === 1 ? 'it is' : 'they are'} (
            {badPages.length === 1 ? 'page' : 'pages'} {pageList(badPages)}).
          </>
        )}
        {sum.substituted && exact > 0 && <> The original font cannot draw the new text everywhere; Noto Sans is used there.</>}
      </>
    );
  }

  return (
    <Dialog
      title="Find and replace text"
      onClose={() => close()}
      onSubmit={() => choose('all')}
      submitLabel="Replace all"
      submitDisabled={!ready || exact === 0}
      width={500}
      footerStart={
        <Button onClick={() => choose('step')} disabled={!ready || total === 0}>
          Replace one by one…
        </Button>
      }
    >
      <Field label="Find">
        <TextInput value={find} onChange={setFind} autoFocus />
      </Field>
      <Field label="Replace with" hint="Leave empty to delete the text">
        <TextInput value={replacement} onChange={setReplacement} />
      </Field>
      <Field label="Pages" hint="e.g. 1-3, 5, 8-  ·  Empty means all pages">
        <TextInput value={range} onChange={setRange} placeholder={`All ${count} pages`} invalid={!pages} />
      </Field>
      <div className="fr-checks">
        <Checkbox checked={matchCase} onChange={setMatchCase} label="Match case" />
        <Checkbox checked={wholeWords} onChange={setWholeWords} label="Whole words only" />
      </div>
      <p className="fr-status" role="status" aria-live="polite">
        {status}
      </p>
    </Dialog>
  );
}
