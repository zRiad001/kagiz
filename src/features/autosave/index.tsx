// Crash safety: while a document has unsaved changes a recovery copy is written to the
// app's data folder every few minutes. On the next start it is offered on the start sheet.
import { useEffect, useState } from 'react';
import { currentPdfBytes, state } from '../app';
import type { Feature } from '../api';
import { hasDesktop, recovery, type RecoveryInfo } from '../../platform';
import { useStore } from '../../store';
import { autosaveEnabled, usePrefs } from '../preferences/store';
import { relativeTime } from '../recent/recentStore';
import './autosave.css';

const EVERY_MS = 2 * 60_000;
/** Waits for this much quiet after the last key or pointer input before it builds the PDF. */
const QUIET_INPUT_MS = 1500;

/** One id per window, so two windows never overwrite each other's copy. */
const owner = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join('');

let lastPages: unknown = null;
let lastAnnots: unknown = null;
/**
 * The user typed or clicked since the last copy. Some edits (typed
 * form values, bookmarks) live outside pages and annotations; every edit needs input.
 */
let touched = false;
let lastInput = 0;
let writing = false;

/** Something may be in the document that the last copy does not have. */
function changedSinceCopy() {
  const s = state();
  return touched || s.pages !== lastPages || s.annots !== lastAnnots;
}

/** Writes a recovery copy when the document changed since the last one. */
export async function autosaveNow(force = false): Promise<boolean> {
  const s = state();
  if (!hasDesktop || writing || s.busy || !s.dirty || s.pages.length === 0) return false;
  // Preferences > Saving > "Keep a recovery copy while I work"
  if (!autosaveEnabled()) return false;
  // Nothing new since the last copy: no work at all.
  if (!force && !changedSinceCopy()) return false;
  writing = true;
  const wasTouched = touched;
  touched = false;
  try {
    const bytes = await currentPdfBytes();
    const ok = await recovery.write({ owner, name: s.docName ?? 'document.pdf', path: s.filePath ?? undefined, bytes });
    if (ok) {
      lastPages = s.pages;
      lastAnnots = s.annots;
    } else touched ||= wasTouched;
    return ok;
  } catch (e) {
    touched ||= wasTouched;
    console.error('autosave failed', e);
    return false;
  } finally {
    writing = false;
  }
}

function dropCopy() {
  lastPages = lastAnnots = null;
  touched = false;
  recovery.clear(owner);
}

/** The copy is due: wait for a quiet, idle moment so building the PDF never janks typing or scrolling. */
let waiting = false;
function due() {
  if (waiting || !changedSinceCopy()) return;
  const quietFor = Date.now() - lastInput;
  if (quietFor < QUIET_INPUT_MS) {
    waiting = true;
    setTimeout(() => {
      waiting = false;
      due();
    }, QUIET_INPUT_MS - quietFor);
    return;
  }
  waiting = true;
  const run = () => {
    waiting = false;
    void autosaveNow();
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 10_000 });
  else run();
}

/*
 * The periodic write only runs while it can do something: a document is open with
 * unsaved changes, recovery copies are switched on, and the window is visible (leaving
 * the window writes a copy straight away, and nothing changes while it is hidden).
 * Otherwise no timer exists at all.
 */
let timer: ReturnType<typeof setInterval> | undefined;
function schedule() {
  const s = state();
  const wanted = s.dirty && s.pages.length > 0 && autosaveEnabled() && !document.hidden;
  if (wanted && timer === undefined) timer = setInterval(due, EVERY_MS);
  else if (!wanted && timer !== undefined) {
    clearInterval(timer);
    timer = undefined;
  }
}

if (hasDesktop) {
  const input = () => {
    lastInput = Date.now();
    // Set even while clean: the input that makes the document dirty may arrive first.
    touched = true;
  };
  for (const type of ['keydown', 'pointerup', 'input', 'change']) document.addEventListener(type, input, { capture: true, passive: true });
  // Leaving the window is the moment a crash or a shutdown is most likely to cost work
  // (autosaveNow does nothing when there is nothing new since the last copy).
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void autosaveNow();
    schedule();
  });
  // A clean save or closing the document makes the copy obsolete.
  useStore.subscribe((s, prev) => {
    if ((prev.dirty && !s.dirty) || (prev.pages.length > 0 && s.pages.length === 0)) dropCopy();
    if (s.dirty !== prev.dirty || s.pages.length > 0 !== prev.pages.length > 0) schedule();
  });
  usePrefs.subscribe((p, prev) => {
    if (p.autosave !== prev.autosave) schedule();
  });
  schedule();
  Object.assign((window as unknown as { kagiz: object }).kagiz, { autosaveNow, autosaveOwner: owner });
}

function Recovery() {
  const [copies, setCopies] = useState<RecoveryInfo[]>([]);
  useEffect(() => {
    if (hasDesktop) void recovery.list().then(setCopies);
  }, []);
  if (!copies.length) return null;

  const restore = async (c: RecoveryInfo) => {
    const doc = await recovery.read(c.owner);
    if (!doc) {
      state().notify('That recovery copy could not be read.', 'error');
      setCopies((x) => x.filter((y) => y.owner !== c.owner));
      return;
    }
    await state().openDocs([doc], 'replace');
    state().markDirty();
    recovery.clear(c.owner);
    setCopies((x) => x.filter((y) => y.owner !== c.owner));
    void autosaveNow(true);
  };
  const discard = (c: RecoveryInfo) => {
    recovery.clear(c.owner);
    setCopies((x) => x.filter((y) => y.owner !== c.owner));
  };

  return (
    <section className="recover" aria-label="Unsaved changes from last time">
      <h2>Kagiz closed before these were saved</h2>
      <ul>
        {copies.slice(0, 3).map((c) => (
          <li key={c.owner}>
            <span className="recover-text">
              <span className="recover-name">{c.name}</span>
              <span className="recover-when">Last kept {relativeTime(c.savedAt).toLowerCase()}</span>
            </span>
            <button type="button" className="btn btn-primary" onClick={() => void restore(c)}>
              Restore unsaved changes
            </button>
            <button type="button" className="btn" onClick={() => discard(c)}>
              Discard
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const feature: Feature = {
  id: 'autosave',
  emptyState: Recovery,
};

export default feature;
