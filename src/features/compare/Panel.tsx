import { Fragment } from 'react';
import { ArrowLeftRight, FileDiff, RefreshCw, X } from 'lucide-react';
import { Button, IconButton, state, useStore } from '../app';
import { hunks, type Piece } from './compare';
import { compareWith, plural, saveReport, useCompare } from './store';
import './compare.css';

/* ---------- panel ---------- */

function Excerpt({ pieces, swapped }: { pieces: Piece[]; swapped: boolean }) {
  return (
    <p className="cmp-hunk">
      {pieces.map((p, i) => {
        if (p.kind === 'same') return <Fragment key={i}>{p.text}</Fragment>;
        const added = (p.kind === 'this') !== swapped;
        const text = p.text.trim();
        if (!text) return <Fragment key={i}>{p.text}</Fragment>;
        // Spaces and line breaks around a change stay outside the mark.
        const before = /^\s/.test(p.text) ? ' ' : '';
        const after = /\s$/.test(p.text) ? ' ' : '';
        const mark = added ? (
          <ins className="cmp-add">
            <span className="cmp-sign" aria-hidden>
              +
            </span>
            {text}
          </ins>
        ) : (
          <del className="cmp-del">
            <span className="cmp-sign" aria-hidden>
              −
            </span>
            {text}
          </del>
        );
        return (
          <Fragment key={i}>
            {before}
            {mark}
            {after}
          </Fragment>
        );
      })}
    </p>
  );
}

export function ComparePanel() {
  const { result, swapped } = useCompare();
  const current = useStore((s) => s.current);
  const count = useStore((s) => s.pages.length);

  if (!result) {
    return (
      <>
        <p className="side-empty">
          Compare this document with another version of it to see, page by page, which words were added and which were removed.
        </p>
        <div className="cmp-start">
          <Button icon={FileDiff} onClick={() => void compareWith()}>
            Choose a PDF to compare
          </Button>
        </div>
      </>
    );
  }

  const added = (p: { inThis: number; inOther: number }) => (swapped ? p.inOther : p.inThis);
  const removed = (p: { inThis: number; inOther: number }) => (swapped ? p.inThis : p.inOther);
  const changed = result.pages.filter((p) => p.inThis || p.inOther || p.only);
  const same = result.pages.filter((p) => !(p.inThis || p.inOther || p.only));
  const sumAdded = result.pages.reduce((n, p) => n + added(p), 0);
  const sumRemoved = result.pages.reduce((n, p) => n + removed(p), 0);
  const older = swapped ? 'this document' : result.otherName;
  const newer = swapped ? result.otherName : 'this document';
  const stale = count !== result.thisPages;

  return (
    <div className="cmp">
      <div className="cmp-head">
        <p className="cmp-dir">
          Changes from <b>{older}</b> to <b>{newer}</b>
        </p>
        <p className="cmp-sum">
          {changed.length ? `${changed.length} of ${plural(Math.max(result.thisPages, result.otherPages), 'page')} ${changed.length === 1 ? 'differs' : 'differ'}` : 'No differences in the text'}
          {changed.length > 0 && (
            <>
              {' · '}
              <span className="cmp-count-add">+{sumAdded}</span> <span className="cmp-count-del">−{sumRemoved}</span> words
            </>
          )}
        </p>
        <p className="cmp-legend">
          <ins className="cmp-add">
            <span className="cmp-sign" aria-hidden>
              +
            </span>
            added
          </ins>{' '}
          <del className="cmp-del">
            <span className="cmp-sign" aria-hidden>
              −
            </span>
            removed
          </del>
        </p>
        <div className="cmp-tools">
          <Button onClick={() => void saveReport()}>Save report</Button>
          <span className="cmp-spacer" />
          <IconButton icon={ArrowLeftRight} label="Swap older and newer" small onClick={() => useCompare.setState({ swapped: !swapped })} />
          <IconButton icon={RefreshCw} label="Compare with another PDF" small onClick={() => void compareWith()} />
          <IconButton icon={X} label="Close comparison" small onClick={() => useCompare.setState({ result: null })} />
        </div>
        {stale && <p className="cmp-stale">The page count has changed since this comparison. Compare again for an up-to-date result.</p>}
      </div>
      <div className="side-scroll cmp-list">
        {changed.map((p) => {
          const inDoc = p.index < count;
          const label =
            p.only === 'this'
              ? swapped
                ? 'Removed page'
                : 'Added page'
              : p.only === 'other'
                ? swapped
                  ? 'Added page (not in this document)'
                  : 'Removed page (not in this document)'
                : null;
          return (
            <section key={p.index} className={`cmp-page${inDoc && p.index === current ? ' is-current' : ''}`}>
              <button
                type="button"
                className="cmp-page-head"
                disabled={!inDoc}
                onClick={() => state().goTo(p.index)}
                title={inDoc ? `Go to page ${p.index + 1}` : undefined}
              >
                <span className="cmp-page-no">Page {p.index + 1}</span>
                <span className="cmp-page-counts">
                  {added(p) > 0 && <span className="cmp-count-add">+{added(p)}</span>}
                  {removed(p) > 0 && <span className="cmp-count-del">−{removed(p)}</span>}
                </span>
              </button>
              {label ? (
                <p className="cmp-note">{label}</p>
              ) : (
                hunks(p.pieces).map((h, i) => <Excerpt key={i} pieces={h.pieces} swapped={swapped} />)
              )}
            </section>
          );
        })}
        {same.length > 0 && (
          <p className="side-empty cmp-same">
            {same.length === result.pages.length
              ? 'Every page has the same text.'
              : `No differences on ${same.length === 1 ? 'page' : 'pages'} ${same.map((p) => p.index + 1).join(', ')}.`}
          </p>
        )}
        <p className="side-empty">Only text is compared. Changes to pictures, drawings or layout are not shown.</p>
      </div>
    </div>
  );
}
