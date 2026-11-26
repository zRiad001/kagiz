// "Present": every bit of chrome hidden, one page fitted to the screen.
import { useEffect, useRef, useState } from 'react';
import { pageSize } from '../../doc';
import { PageView } from '../../ui/PageView';
import { useViewPages } from '../../ui/Viewer';
import { state, useStore } from '../app';
import { startPresenting, stopPresenting } from './presenting';
import { useView } from './store';
import './view-modes.css';

export { startPresenting, stopPresenting };

const NEXT = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n', 'N']);
const PREV = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P']);

function Show() {
  const pages = useViewPages();
  const night = useView((s) => s.night);
  const [i, setI] = useState(() => state().current);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [idle, setIdle] = useState(false);
  const [hint, setHint] = useState(true);
  const iRef = useRef(i);
  iRef.current = i;

  const go = (to: number) => setI(Math.max(0, Math.min(state().pages.length - 1, to)));

  // leaving puts the reader on the page they presented last
  useEffect(() => () => state().goTo(iRef.current), []);

  useEffect(() => {
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    // Esc in full screen is taken by the browser: leaving full screen ends the show
    let wasFull = !!document.fullscreenElement;
    const onFull = () => {
      if (document.fullscreenElement) wasFull = true;
      else if (wasFull) stopPresenting();
    };
    document.addEventListener('fullscreenchange', onFull);
    // links inside the presentation jump through the store
    const unsub = useStore.subscribe((s, prev) => {
      if (s.nav.n !== prev.nav.n) setI(s.nav.page);
    });
    const t = setTimeout(() => setHint(false), 2500);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFull);
      unsub();
      clearTimeout(t);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F11' || e.key === 'F12') return;
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      if (e.key === 'Escape') stopPresenting();
      else if (NEXT.has(e.key)) go(iRef.current + 1);
      else if (PREV.has(e.key)) go(iRef.current - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(state().pages.length - 1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // hide the pointer when it rests
  useEffect(() => {
    let t = setTimeout(() => setIdle(true), 1800);
    const move = () => {
      setIdle(false);
      clearTimeout(t);
      t = setTimeout(() => setIdle(true), 1800);
    };
    window.addEventListener('pointermove', move);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointermove', move);
    };
  }, []);

  const page = pages[Math.min(i, pages.length - 1)];
  if (!page) return null;
  const [w, h] = pageSize(page);
  const scale = Math.min(size.w / w, size.h / h);
  const pw = w * scale;
  const ph = h * scale;

  return (
    <div
      className={`present${idle ? ' is-idle' : ''}${night ? ' is-night' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={`Presenting page ${i + 1} of ${pages.length}`}
      onClick={(e) => {
        if (e.button === 0) go(i + 1);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        go(i - 1);
      }}
    >
      <PageView
        key={page.key}
        page={page}
        index={i}
        scale={scale}
        style={{ left: (size.w - pw) / 2, top: (size.h - ph) / 2, width: pw, height: ph }}
        quads={null}
        activeQuads={null}
      />
      <div className={`present-hint${hint ? ' is-shown' : ''}`} aria-live="polite">
        Page {i + 1} of {pages.length} · click or press the arrow keys to move · Esc to leave
      </div>
    </div>
  );
}

export function Presentation() {
  const on = useView((s) => s.presenting);
  const hasDoc = useStore((s) => s.pages.length > 0);
  useEffect(() => {
    if (on && !hasDoc) stopPresenting();
  }, [on, hasDoc]);
  return on && hasDoc ? <Show /> : null;
}
