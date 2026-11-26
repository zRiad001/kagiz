// Recognise text (OCR): the dialog, the run and the result. Loaded on first use; the
// tesseract engine and the text-layer writer load later still, when recognition starts.
import { useEffect, useState } from 'react';
import type { PDFPageProxy } from 'pdfjs-dist';
import {
  Button,
  Dialog,
  Field,
  Segmented,
  notify,
  openCurrentPdf,
  openDialog,
  pageProxy,
  parsePageRange,
  state,
  transformDocument,
  withBusy,
} from '../app';
import { RangeField, selectedRangeText } from '../watermark/lib';
import type { OcrLang } from './engine';
import type { PlacedWord } from './textLayer';
import { useRun } from './store';
import { showTextViewer, type PageText } from './TextViewer';
import './ocr.css';

type PagesMode = 'blank' | 'all' | 'range';

interface Options {
  lang: OcrLang;
  mode: PagesMode;
  range: string;
}

// Remembered for the session.
let last: Options = { lang: 'eng', mode: 'blank', range: '' };

/** A page counts as having text when pdf.js finds at least this many visible characters. */
const MIN_CHARS = 12;

async function hasText(proxy: PDFPageProxy): Promise<boolean> {
  const tc = await proxy.getTextContent();
  let n = 0;
  for (const it of tc.items) if ('str' in it) n += it.str.replace(/\s+/g, '').length;
  return n >= MIN_CHARS;
}

/* ---------- dialog ---------- */

function estimate(pages: number, lang: OcrLang): string {
  const slow = lang === 'eng+aze' ? 1.6 : 1;
  const lo = Math.round((pages * 2 + 3) * slow);
  const hi = Math.round((pages * 15 + 3) * slow);
  const fmt = (s: number) => (s < 90 ? `${s} seconds` : `${Math.round(s / 60)} minutes`);
  if (pages <= 0) return '';
  return `For ${pages} ${pages === 1 ? 'page' : 'pages'}, expect ${fmt(lo)} to ${fmt(hi)}.`;
}

function OcrDialog({ close }: { close: (o?: Options) => void }) {
  const count = state().pages.length;
  const [lang, setLang] = useState<OcrLang>(last.lang);
  const sel = selectedRangeText();
  const [mode, setMode] = useState<PagesMode>(sel ? 'range' : last.mode);
  const [range, setRange] = useState(sel || last.range);
  const [blank, setBlank] = useState<number[] | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const out: number[] = [];
      for (let i = 0; i < count && alive; i++) if (!(await hasText(await pageProxy(i)))) out.push(i);
      if (alive) setBlank(out);
    })().catch(() => alive && setBlank([]));
    return () => {
      alive = false;
    };
  }, [count]);

  const parsed = mode === 'range' ? parsePageRange(range, count) : null;
  const rangeBad = mode === 'range' && !parsed;
  const chosen = mode === 'blank' ? (blank?.length ?? 0) : mode === 'all' ? count : (parsed?.length ?? 0);
  const blankSet = new Set(blank ?? []);
  const withText = mode === 'blank' ? 0 : mode === 'all' ? count - blankSet.size : (parsed ?? []).filter((i) => !blankSet.has(i)).length;
  const disabled = rangeBad || (mode === 'blank' && (blank === null || blank.length === 0)) || chosen === 0;

  let pagesHint: string;
  if (blank === null) pagesHint = 'Checking which pages have text…';
  else if (mode === 'blank')
    pagesHint = blank.length
      ? `${blank.length} of ${count} ${count === 1 ? 'page has' : 'pages have'} no text.`
      : 'Every page already has text. Choose All pages to recognise them anyway.';
  else if (withText > 0 && blank !== null)
    pagesHint = `${withText} of the chosen pages already ${withText === 1 ? 'has' : 'have'} text. They get a hidden second copy, so search may find words twice.`;
  else pagesHint = mode === 'range' ? 'e.g. 1-3, 5, 8-' : `${count} ${count === 1 ? 'page' : 'pages'}.`;

  return (
    <Dialog
      title="Recognise text"
      onClose={() => close()}
      onSubmit={() => close({ lang, mode, range })}
      submitLabel="Recognise text"
      submitDisabled={disabled}
      width={500}
    >
      <p className="dialog-text">
        Finds the words in scanned pages and adds them as invisible text, so you can search, select and copy them. The pages look
        exactly the same afterwards.
      </p>
      <Field label="Language">
        <Segmented
          label="Language"
          value={lang}
          onChange={setLang}
          options={[
            { value: 'eng', label: 'English' },
            { value: 'aze', label: 'Azerbaijani' },
            { value: 'eng+aze', label: 'Both' },
          ]}
        />
      </Field>
      <Field label="Which pages" hint={mode === 'range' ? undefined : pagesHint}>
        <Segmented
          label="Pages"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'blank', label: 'Without text' },
            { value: 'all', label: 'All pages' },
            { value: 'range', label: 'Range' },
          ]}
        />
      </Field>
      {mode === 'range' && (
        <RangeField value={range} onChange={setRange} count={count} />
      )}
      <div className="group ocr-note">
        <span className="group-title">How long it takes</span>
        <p className="dialog-text">
          Recognition runs on this computer and nothing is uploaded. It takes a few seconds per page, up to about 15 on a slower computer
          {lang === 'eng+aze' ? ', a little longer with both languages' : ''}. {estimate(chosen, lang)} You can stop at any time and
          keep the pages already done.
        </p>
      </div>
    </Dialog>
  );
}

/* ---------- stop button shown over the busy indicator ---------- */

export function StopOverlay() {
  const { running, stop } = useRun();
  useEffect(() => {
    if (!running) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        stop?.();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [running, stop]);
  if (!running) return null;
  return (
    <div className="ocr-stop">
      <Button onClick={() => stop?.()} title="Esc">
        Stop
      </Button>
      <span>Pages already recognised are kept.</span>
    </div>
  );
}

/* ---------- the result ---------- */

const pagesText = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;

/** What was done and what it means, with the way to see the text. Resolves true for "Show recognised text". */
function ResultDialog({ headline, close }: { headline: string; close: (show?: boolean) => void }) {
  return (
    <Dialog title="Text recognised" onClose={() => close()} onSubmit={() => close(true)} submitLabel="Show recognised text" cancelLabel="Done" width={440}>
      <p className="ocr-result-head">{headline}</p>
      <p className="dialog-text">The text of these pages can now be selected, copied and searched. The pages look the same as before.</p>
    </Dialog>
  );
}

/** The words of one page as plain text, line breaks where tesseract ended a line. */
function textOfWords(words: PlacedWord[]): string {
  let out = '';
  for (const w of words) out += w.text + (w.space ? ' ' : '\n');
  return out.replace(/[ \t]+\n/g, '\n').trim();
}

/* ---------- the run ---------- */

const STOPPED = Symbol('stopped');

interface PageResult {
  index: number;
  words: PlacedWord[];
}

async function recognise(opts: Options) {
  const total = state().pages.length;
  const wanted =
    opts.mode === 'range' ? (parsePageRange(opts.range, total) ?? []) : Array.from({ length: total }, (_, i) => i);

  let stopRequested = false;
  let signalStop: (v: typeof STOPPED) => void = () => {};
  const stopSignal = new Promise<typeof STOPPED>((resolve) => (signalStop = resolve));

  const outcome = await withBusy('Recognising text', async (progress) => {
    progress('Starting text recognition');
    const { startEngine, wordsOf } = await import('./engine');
    const { pdf, close } = await openCurrentPdf();
    const results: PageResult[] = [];
    let done = 0;
    let engine: Awaited<ReturnType<typeof startEngine>> | null = null;
    useRun.setState({
      running: true,
      stop: () => {
        stopRequested = true;
        signalStop(STOPPED);
        void engine?.terminate();
      },
    });
    try {
      const pages: number[] = [];
      for (const i of wanted) {
        if (opts.mode !== 'blank' || !(await hasText(await pdf.getPage(i + 1)))) pages.push(i);
      }
      if (!pages.length) return { results, done, planned: 0, stopped: false };
      const starting = startEngine(opts.lang);
      const started = await Promise.race([starting, stopSignal]);
      if (started === STOPPED) {
        // Stopped while loading: close the engine as soon as it is up.
        starting.then((e) => e.terminate()).catch(() => {});
        return { results, done, planned: pages.length, stopped: true };
      }
      engine = started;
      for (let k = 0; k < pages.length; k++) {
        if (stopRequested) break;
        const index = pages[k];
        const label = `Recognising page ${index + 1} (${k + 1} of ${pages.length})`;
        progress(label);
        engine.onProgress((p) => progress(`${label}, ${Math.round(p * 100)}%`));
        const proxy = await pdf.getPage(index + 1);
        const base = proxy.getViewport({ scale: 1, rotation: proxy.rotate });
        // About 300 dpi, but never wider than 6000 px (very large pages).
        const scale = Math.min(300 / 72, 6000 / Math.max(base.width, base.height));
        const viewport = proxy.getViewport({ scale, rotation: proxy.rotate });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const ctx = canvas.getContext('2d', { alpha: false })!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        // Annotations are not page content: recognising them would leave ghost text behind.
        await proxy.render({ canvas, canvasContext: ctx, viewport, annotationMode: 0 }).promise;
        const job = engine.worker.recognize(canvas, {}, { blocks: true, text: false });
        const res = await Promise.race([job, stopSignal]);
        canvas.width = canvas.height = 0;
        if (res === STOPPED) break;
        const words: PlacedWord[] = [];
        for (const w of wordsOf(res.data.blocks)) {
          const [ax, ay] = viewport.convertToPdfPoint(w.x0, w.by0) as number[];
          const [bx, by] = viewport.convertToPdfPoint(w.x1, w.by1) as number[];
          const len = Math.hypot(bx - ax, by - ay);
          if (!(len > 0)) continue;
          words.push({
            text: w.text,
            x: ax,
            y: ay,
            ux: (bx - ax) / len,
            uy: (by - ay) / len,
            width: len,
            size: Math.max(1, w.lineHeight / scale),
            space: !w.eol,
          });
        }
        results.push({ index, words });
        done++;
      }
      return { results, done, planned: pages.length, stopped: stopRequested };
    } finally {
      useRun.setState({ running: false, stop: null });
      await engine?.terminate().catch(() => {});
      close();
    }
  });
  if (!outcome) return;

  const { results, done, planned, stopped } = outcome;
  if (planned === 0) {
    notify(opts.mode === 'blank' ? 'Every page already has text. Nothing was recognised.' : 'No pages to recognise.');
    return;
  }
  const withWords = results.filter((r) => r.words.length);
  if (!withWords.length) {
    notify(stopped ? 'Recognition stopped. No text was added.' : 'No text was found on the chosen pages.');
    return;
  }
  const ok = await transformDocument('Adding recognised text', async (doc, progress) => {
    const { embedTextFont, writeInvisibleText } = await import('./textLayer');
    const font = await embedTextFont(doc);
    withWords.forEach((r, i) => {
      progress(`Adding text to page ${r.index + 1} (${i + 1} of ${withWords.length})`);
      writeInvisibleText(doc.getPage(r.index), font, r.words);
    });
  });
  if (!ok) return;
  const headline = stopped
    ? `Recognition stopped. Text recognised on ${pagesText(done)} of ${planned}.`
    : `Text recognised on ${pagesText(withWords.length)}${withWords.length < done ? ` (${done - withWords.length} had no readable text)` : ''}`;
  const show = await openDialog<boolean>((close) => <ResultDialog headline={headline} close={close} />);
  if (!show) return;
  const pages: PageText[] = withWords.map((r) => ({ index: r.index, text: textOfWords(r.words) }));
  await showTextViewer({ title: 'Recognised text', pages, recognised: true });
}

export async function runOcr() {
  const opts = await openDialog<Options>((close) => <OcrDialog close={close} />);
  if (!opts) return;
  last = opts;
  await recognise(opts);
}
