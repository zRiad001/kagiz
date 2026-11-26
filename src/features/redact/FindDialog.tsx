import { useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox, Dialog, Field, Select, TextInput, parsePageRange, useStore } from '../app';
import { buildRegex, findMatches, PATTERNS, type Match, type PatternId } from './textFind';

type Kind = PatternId | 'text';

// remembered for the session
let last = { pattern: 'text' as Kind, term: '', regex: false, matchCase: false, range: '' };

const KINDS: { value: Kind; label: string }[] = [
  { value: 'text', label: 'Text I type' },
  ...(Object.keys(PATTERNS) as PatternId[]).map((k) => ({ value: k, label: PATTERNS[k].label })),
];

export function FindDialog({ close }: { close: (m?: Match[]) => void }) {
  const pages = useStore((s) => s.pages);
  const [pattern, setPattern] = useState<Kind>(last.pattern);
  const [term, setTerm] = useState(last.term);
  const [regex, setRegex] = useState(last.regex);
  const [matchCase, setMatchCase] = useState(last.matchCase);
  const [range, setRange] = useState(last.range);
  const [found, setFound] = useState<{ matches: Match[]; busy: boolean; error: string | null }>({ matches: [], busy: false, error: null });

  // The dialog frame focuses its close button; put the cursor in the first field instead.
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => body.current?.querySelector<HTMLElement>('input.input, select')?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  const idx = useMemo(() => parsePageRange(range, pages.length), [range, pages.length]);
  const built = useMemo(() => {
    try {
      return { re: buildRegex({ pattern, term, regex, matchCase }), error: null };
    } catch {
      return { re: null, error: 'This is not a valid regular expression.' };
    }
  }, [pattern, term, regex, matchCase]);

  useEffect(() => {
    let off = false;
    if (!built.re || !idx) {
      setFound({ matches: [], busy: false, error: built.error });
      return;
    }
    setFound((f) => ({ ...f, busy: true, error: null }));
    const keep = pattern !== 'text' && 'keep' in PATTERNS[pattern] ? (PATTERNS[pattern] as { keep: (s: string) => boolean }).keep : undefined;
    const t = setTimeout(() => {
      findMatches(
        idx.map((i) => ({ page: pages[i], index: i })),
        built.re!,
        keep,
        () => off,
      )
        .then((matches) => !off && setFound({ matches, busy: false, error: null }))
        .catch((e: Error) => !off && setFound({ matches: [], busy: false, error: e.message }));
    }, 220);
    return () => {
      off = true;
      clearTimeout(t);
    };
  }, [built, idx, pages, pattern]);

  const n = found.matches.length;
  const pageCount = new Set(found.matches.map((m) => m.pageKey)).size;
  const status = found.error
    ? found.error
    : !built.re
      ? 'Type the text to look for.'
      : found.busy
        ? 'Searching…'
        : n
          ? `${n} ${n === 1 ? 'match' : 'matches'} on ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}`
          : 'No matches.';

  const submit = () => {
    last = { pattern, term, regex, matchCase, range };
    close(found.matches);
  };

  return (
    <Dialog
      title="Find and mark for redaction"
      onClose={() => close()}
      onSubmit={submit}
      submitLabel={n ? `Mark ${n} ${n === 1 ? 'match' : 'matches'}` : 'Mark matches'}
      submitDisabled={!n || found.busy}
      width={500}
    >
      <div className="rd-find" ref={body}>
      <Field label="Look for">
        <Select value={pattern} onChange={setPattern} options={KINDS} />
      </Field>
      {pattern === 'text' && (
        <>
          <Field label="Text">
            <TextInput value={term} onChange={setTerm} autoFocus invalid={!!built.error} placeholder="A name, a number, a word…" />
          </Field>
          <Field label="">
            <span className="rd-checks">
              <Checkbox checked={matchCase} onChange={setMatchCase} label="Match case" />
              <Checkbox checked={regex} onChange={setRegex} label="Regular expression" />
            </span>
          </Field>
        </>
      )}
      <Field label="Pages" hint="e.g. 1-3, 5, 8- (empty means all pages)">
        <TextInput value={range} onChange={setRange} invalid={!idx} placeholder="All pages" />
      </Field>
      <div className="rd-found" aria-live="polite">
        <div className={`rd-found-status${found.error ? ' is-error' : ''}`}>{status}</div>
        {n > 0 && !found.busy && (
          <ul className="rd-found-list">
            {found.matches.slice(0, 6).map((m, i) => (
              <li key={i}>
                <span className="rd-found-page">p. {m.pageIndex + 1}</span>
                <span className="rd-found-text">{m.text}</span>
              </li>
            ))}
            {n > 6 && <li className="rd-found-more">and {n - 6} more</li>}
          </ul>
        )}
      </div>
      </div>
    </Dialog>
  );
}
