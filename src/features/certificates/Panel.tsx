import { useState } from 'react';
import { ChevronRight, ShieldAlert, ShieldCheck, ShieldQuestion, ShieldX, SquareDashed, Check, X, Info, TriangleAlert } from 'lucide-react';
import { state, useStore } from '../app';
import { docResults, useCerts } from './store';
import './certificates.css';
import { describe, laterSigners, signerName, whenText, type Tone } from './verdict';
import type { SigEntry } from './verify';

const TONE_ICON = { ok: Check, bad: X, warn: TriangleAlert, info: Info };
const SUMMARY_ICON = { ok: ShieldCheck, bad: ShieldX, warn: ShieldAlert, info: ShieldQuestion };

function docPageOf(srcId: string, page: number) {
  return state().pages.findIndex((p) => p.srcId === srcId && p.index === page);
}

function Details({ e }: { e: SigEntry }) {
  const c = e.cms?.signer;
  const rows: [string, string][] = [];
  if (c) {
    const subj = [c.subject.CN, c.subject.O, c.subject.E, c.subject.C].filter(Boolean).join(', ');
    rows.push(['Certificate', subj || c.name]);
    rows.push(['Issued by', c.selfSigned ? 'Itself (self-signed)' : c.issuerName]);
    rows.push(['Key', c.keyLabel]);
    rows.push(['Valid', `${c.notBefore.toISOString().slice(0, 10)} to ${c.notAfter.toISOString().slice(0, 10)}`]);
    rows.push(['Serial', c.serial]);
    rows.push(['SHA-256', c.fingerprint.replace(/(..)(?!$)/g, '$1 ')]);
  }
  if (e.cms) rows.push(['Hash', e.cms.digestName ?? e.cms.digestOid]);
  if (e.subFilter) rows.push(['Format', e.subFilter]);
  if (e.byteRange) rows.push(['Signed bytes', e.byteRange.join(' ')]);
  rows.push(['Field', e.field]);
  return (
    <dl className="cs-details">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Entry({ srcId, e, all }: { srcId: string; e: SigEntry; all: SigEntry[] }) {
  const [open, setOpen] = useState(false);
  const at = e.page >= 0 ? docPageOf(srcId, e.page) : -1;
  if (!e.signed) {
    return (
      <li className="cs-sig is-empty" data-state="empty">
        <div className="cs-head">
          <SquareDashed size={16} aria-hidden className="cs-icon" />
          <span className="cs-name">Empty signature field</span>
        </div>
        <div className="cs-meta">
          {e.field}
          {at >= 0 && (
            <>
              {' · '}
              <button type="button" className="cs-link" onClick={() => state().goTo(at)}>
                page {at + 1}
              </button>
            </>
          )}
        </div>
      </li>
    );
  }
  const { summary, lines } = describe(e, laterSigners(e, all));
  const Icon = SUMMARY_ICON[summary.tone];
  return (
    <li className={`cs-sig tone-${summary.tone}`} data-state={summary.tone}>
      <div className="cs-head">
        <Icon size={17} aria-hidden className="cs-icon" />
        <span className="cs-name" title={signerName(e)}>
          {signerName(e)}
        </span>
      </div>
      <div className="cs-summary">{summary.title}</div>
      <div className="cs-meta">
        <span className="cs-when" title="Time from the signer's computer">
          {whenText(e)}
        </span>
        {at >= 0 && e.rect && (
          <>
            {' · '}
            <button type="button" className="cs-link" onClick={() => state().goTo(at)}>
              page {at + 1}
            </button>
          </>
        )}
        {!e.rect && <> · invisible</>}
      </div>
      {(e.reason || e.location) && (
        <div className="cs-meta">
          {e.reason && <div className="cs-reason">Reason: {e.reason}</div>}
          {e.location && <div className="cs-location">Location: {e.location}</div>}
        </div>
      )}
      <ul className="cs-lines">
        {lines.map((l) => {
          const LIcon = TONE_ICON[l.tone as Tone];
          return (
            <li key={l.key} className={`cs-line tone-${l.tone}`} data-key={l.key}>
              <LIcon size={13} aria-hidden />
              <span>{l.text}</span>
            </li>
          );
        })}
      </ul>
      <button type="button" className="cs-more" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={13} aria-hidden />
        Certificate details
      </button>
      {open && <Details e={e} />}
    </li>
  );
}

export function SignaturesPanel() {
  useCerts((s) => s.results);
  const dirty = useStore((s) => s.dirty);
  useStore((s) => s.pages);
  const groups = docResults();
  const checking = groups.some((g) => g.result.status === 'checking');
  const all = groups.flatMap((g) => g.result.entries);
  const errors = groups.filter((g) => g.result.status === 'error');
  const signed = all.filter((e) => e.signed).length;

  if (!all.length) {
    return (
      <div className="side-scroll">
        {checking ? (
          <p className="side-empty">Checking signatures…</p>
        ) : (
          <p className="side-empty">
            {errors.length
              ? `The signatures of this document could not be read (${errors[0].result.error}).`
              : 'This document has no digital signatures. Use Sign with digital ID to sign it with a certificate.'}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="side-scroll cs-panel">
      <p className="cs-intro">Checked on this computer. Nothing is sent anywhere.</p>
      {dirty && signed > 0 && (
        <p className="cs-note" role="note">
          You have changed this document. Saving those changes rewrites the file, so its signatures will show as changed in the saved file. The
          original file stays as it was.
        </p>
      )}
      {groups.map((g) =>
        g.result.entries.length ? (
          <section key={g.srcId}>
            {groups.length > 1 && <h3 className="cs-src">{g.name}</h3>}
            <ul className="cs-list">
              {g.result.entries.map((e, i) => (
                <Entry key={`${e.field}-${i}`} srcId={g.srcId} e={e} all={g.result.entries} />
              ))}
            </ul>
          </section>
        ) : null,
      )}
    </div>
  );
}
