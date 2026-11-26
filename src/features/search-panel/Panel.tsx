import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { ChevronDown, ChevronUp, Search, Square, X } from 'lucide-react';
import { Button, Checkbox, IconButton, useStore } from '../app';
import {
  MAX_RESULTS,
  clearSearch,
  goToHit,
  isPending,
  setOption,
  setQuery,
  startSearch,
  stepHit,
  stopSearch,
  useSearch,
} from './store';
import type { Found } from './engine';
import './search-panel.css';

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

interface Group {
  pageKey: string;
  page: number;
  items: { f: Found; i: number }[];
}

function Row({ f, i, active }: { f: Found; i: number; active: boolean }) {
  return (
    <div
      id={`sp-hit-${i}`}
      role="option"
      aria-selected={active}
      className={`sp-row${active ? ' is-active' : ''}`}
      // keep the keyboard focus where it is, so the arrow keys keep working after a click
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => goToHit(i)}
    >
      <span className="sp-snip">
        {f.before}
        <mark>{f.match}</mark>
        {f.after}
      </span>
    </div>
  );
}

export function SearchPanel() {
  const s = useSearch();
  const pageCount = useStore((st) => st.pages.length);
  // re-render when the viewer's highlights change hands or its active match moves
  const storeHits = useStore((st) => st.hits);
  const storeActive = useStore((st) => st.activeHit);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const active = storeHits === s.hits && s.hits.length ? storeActive : s.active;

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [s.focusTick]);

  useEffect(() => {
    list.current?.querySelector(`#sp-hit-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, s.found.length]);

  const groups = useMemo(() => {
    const out: Group[] = [];
    s.found.forEach((f, i) => {
      const last = out[out.length - 1];
      if (last && last.pageKey === f.hit.pageKey) last.items.push({ f, i });
      else out.push({ pageKey: f.hit.pageKey, page: f.page, items: [{ f, i }] });
    });
    return out;
  }, [s.found]);

  const running = s.phase === 'running';
  const hasQuery = s.query.trim().length > 0;

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const inBox = e.target === input.current;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!s.found.length) return;
      e.preventDefault();
      stepHit(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (inBox && (isPending() || s.stopped || (s.phase === 'idle' && hasQuery && !s.error))) void startSearch();
      else if (s.found.length) stepHit(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      if (running) stopSearch();
      else if (hasQuery) clearSearch();
      else return;
      e.preventDefault();
      e.stopPropagation();
      input.current?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      if (!s.found.length || inBox) return;
      e.preventDefault();
      goToHit(e.key === 'Home' ? 0 : s.found.length - 1);
    }
  };

  const pagesWithHits = groups.length;

  let status: string | null = null;
  if (running) status = `Searching, page ${Math.min(s.done + 1, s.total)} of ${s.total}…`;
  else if (s.phase === 'done' && s.found.length) {
    status = `${plural(s.found.length, 'result')} on ${plural(pagesWithHits, 'page')}`;
    if (s.stopped) status = `Stopped: ${status} so far`;
  } else if (s.phase === 'done' && s.stopped) status = 'Stopped before any result was found';

  return (
    <div className="sp" onKeyDown={onKey}>
      <div className="sp-head">
        <div className="sp-box">
          <Search size={15} className="sp-box-icon" aria-hidden />
          <input
            ref={input}
            className="input sp-input"
            value={s.query}
            placeholder="Search this document"
            aria-label="Search this document"
            aria-controls="sp-results"
            aria-activedescendant={s.found.length ? `sp-hit-${active}` : undefined}
            aria-invalid={s.error ? true : undefined}
            aria-describedby={s.error ? 'sp-error' : undefined}
            spellCheck={false}
            autoComplete="off"
            disabled={!pageCount}
            onChange={(e) => setQuery(e.target.value)}
          />
          {hasQuery && (
            <button type="button" className="sp-clear" aria-label="Clear search" title="Clear search" onClick={() => {
              clearSearch();
              input.current?.focus();
            }}>
              <X size={14} aria-hidden />
            </button>
          )}
        </div>

        <div className="sp-opts">
          <Checkbox checked={s.options.matchCase} onChange={(v) => setOption('matchCase', v)} label="Match case" />
          <Checkbox checked={s.options.wholeWords} onChange={(v) => setOption('wholeWords', v)} label="Whole words" />
          <Checkbox checked={s.options.regex} onChange={(v) => setOption('regex', v)} label="Regular expression" />
        </div>

        {s.error && (
          <p id="sp-error" className="sp-error" role="alert">
            {s.error}
          </p>
        )}

        {status && (
          <div className="sp-status">
            <span className="sp-count" aria-live="polite">
              {status}
            </span>
            {running ? (
              <Button variant="quiet" icon={Square} onClick={stopSearch} title="Stop searching (Esc)">
                Stop
              </Button>
            ) : (
              s.found.length > 1 && (
                <span className="sp-step">
                  <IconButton icon={ChevronUp} label="Previous result (Shift+Enter)" small onClick={() => stepHit(-1)} />
                  <IconButton icon={ChevronDown} label="Next result (Enter)" small onClick={() => stepHit(1)} />
                </span>
              )
            )}
          </div>
        )}
        {running && (
          <div className="sp-progress" role="progressbar" aria-label="Search progress" aria-valuemin={0} aria-valuemax={s.total} aria-valuenow={s.done}>
            <span style={{ width: `${s.total ? (100 * s.done) / s.total : 0}%` }} />
          </div>
        )}
        {s.truncated && (
          <p className="sp-note">
            Showing the first {MAX_RESULTS.toLocaleString('en')} results. Search for something more specific to see the rest.
          </p>
        )}
      </div>

      {!pageCount ? (
        <p className="side-empty">Open a document to search it.</p>
      ) : s.error ? null : !hasQuery ? (
        <p className="side-empty">
          Find words in the whole document at once. Every match is listed under its page with the words around it. Click a
          match to go there, or press Enter and the arrow keys to move through them.
        </p>
      ) : s.phase === 'done' && !s.found.length && !s.stopped ? (
        <p className="side-empty">
          {s.noText
            ? 'This document has no text to search; it may be a scan. Run text recognition first, then search again.'
            : `Nothing found for “${s.query.trim()}”.${
                s.options.regex
                  ? ' Check the pattern, or turn off Regular expression to search for the words as typed.'
                  : s.options.matchCase || s.options.wholeWords
                    ? ' Try turning off Match case or Whole words.'
                    : ' Check the spelling, or try fewer words.'
              }`}
        </p>
      ) : (
        <div
          id="sp-results"
          ref={list}
          className="side-scroll sp-list"
          role="listbox"
          aria-label="Search results"
          tabIndex={s.found.length ? 0 : -1}
          aria-activedescendant={s.found.length ? `sp-hit-${active}` : undefined}
        >
          {groups.map((g) => (
            <div key={g.pageKey} role="group" aria-labelledby={`sp-pg-${g.pageKey}`}>
              <div id={`sp-pg-${g.pageKey}`} className="sp-page">
                <span>Page {g.page + 1}</span>
                <span className="sp-page-n">{g.items.length}</span>
              </div>
              {g.items.map(({ f, i }) => (
                <Row key={i} f={f} i={i} active={i === active} />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
