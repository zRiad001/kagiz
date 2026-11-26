// Reading aloud itself, loaded the first time it starts.
import { useEffect } from 'react';
import { Pause, Play, Square, Volume2 } from 'lucide-react';
import { IconButton, getSource, notify, state, useStore } from '../app';
import { reading, stopReading, synth, useReader } from './store';
import './read-aloud.css';

async function pageText(i: number): Promise<string> {
  const p = state().pages[i];
  if (!p) return '';
  const proxy = await getSource(p.srcId).pdf.getPage(p.index + 1);
  const content = await proxy.getTextContent();
  let out = '';
  for (const it of content.items as { str?: string; hasEOL?: boolean }[]) {
    if (typeof it.str !== 'string') continue;
    out += it.str;
    out += it.hasEOL ? '\n' : '';
  }
  // join words broken at the end of a line, then make it flow
  return out.replace(/-\n(?=\p{Ll})/gu, '').replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Short pieces: long utterances get cut off by some speech engines. */
function chunks(text: string): string[] {
  const parts = text.match(/[^.!?;:]+[.!?;:]*\s*/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  for (const p of parts) {
    if ((cur + p).length > 220 && cur) {
      out.push(cur.trim());
      cur = '';
    }
    cur += p;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

async function readFrom(i: number) {
  const sp = synth();
  if (!sp) {
    notify('Reading aloud is not available on this computer.', 'error');
    return;
  }
  const mine = ++reading.session;
  sp.cancel();
  const n = state().pages.length;
  for (let page = i; page < n; page++) {
    if (mine !== reading.session) return;
    useReader.setState({ status: 'loading', page });
    if (state().current !== page) state().goTo(page);
    const text = await pageText(page);
    if (mine !== reading.session) return;
    if (!text) continue;
    useReader.setState({ status: sp.paused ? 'paused' : 'playing' });
    for (const piece of chunks(text)) {
      if (mine !== reading.session) return;
      const ok = await new Promise<boolean>((resolve) => {
        const u = new SpeechSynthesisUtterance(piece);
        u.lang = navigator.language || 'en';
        u.onend = () => resolve(true);
        u.onerror = (e) => resolve(e.error === 'interrupted' || e.error === 'canceled' ? false : true);
        sp.speak(u);
      });
      if (!ok) return;
    }
  }
  if (mine === reading.session) {
    useReader.setState({ status: 'off' });
    notify(n > i ? 'Finished reading' : 'Nothing to read');
  }
}

export function startReading() {
  const s = state();
  if (!s.pages.length) return;
  const sp = synth();
  if (sp && !sp.getVoices().length) {
    // voices load lazily; give them a moment once
    sp.getVoices();
  }
  void readFrom(s.current).catch((e) => {
    console.error(e);
    stopReading();
    notify('Reading aloud failed. Try again.', 'error');
  });
}

function togglePause() {
  const sp = synth();
  if (!sp) return;
  if (useReader.getState().status === 'paused') {
    sp.resume();
    useReader.setState({ status: 'playing' });
  } else {
    sp.pause();
    useReader.setState({ status: 'paused' });
  }
}

export function ReaderBar() {
  const status = useReader((s) => s.status);
  const page = useReader((s) => s.page);
  const count = useStore((s) => s.pages.length);

  useEffect(() => {
    if (status !== 'off' && !count) stopReading();
  }, [status, count]);
  useEffect(() => () => stopReading(), []);

  // Esc stops reading while the bar is shown
  const shown = status !== 'off';
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      stopReading();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shown]);

  if (status === 'off') return null;
  return (
    <div className="reader-bar" role="toolbar" aria-label="Read aloud">
      <Volume2 size={16} aria-hidden className="reader-icon" />
      <span className="reader-text" aria-live="polite">
        {status === 'loading' ? 'Getting the text…' : status === 'paused' ? `Paused on page ${page + 1}` : `Reading page ${page + 1} of ${count}`}
      </span>
      <IconButton
        icon={status === 'paused' ? Play : Pause}
        label={status === 'paused' ? 'Resume' : 'Pause'}
        small
        onClick={togglePause}
        disabled={status === 'loading'}
      />
      <IconButton icon={Square} label="Stop reading (Esc)" small onClick={stopReading} />
    </div>
  );
}

