// Text recognition with tesseract.js, fully offline: the worker script, the wasm core
// and the language data are files of the app itself (Vite copies them on build).
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import workerUrl from 'tesseract.js/dist/worker.min.js?url';
// The ".wasm.js" build carries its wasm inside, so no second file has to be located at run time.
import coreUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import engUrl from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';
import azeUrl from '@tesseract.js-data/aze/4.0.0_best_int/aze.traineddata.gz?url';

export type OcrLang = 'eng' | 'aze' | 'eng+aze';

const abs = (u: string) => new URL(u, document.baseURI).href;

/**
 * tesseract.js always fetches `${langPath}/${code}.traineddata.gz`, but Vite gives every
 * file a hashed name. A tiny wrapper worker maps those requests to the real local files
 * before loading the tesseract worker script.
 */
function wrapperWorkerUrl(): string {
  const map = { eng: abs(engUrl), aze: abs(azeUrl) };
  const src = [
    `const MAP = ${JSON.stringify(map)};`,
    'const realFetch = self.fetch.bind(self);',
    'self.fetch = (url, opts) => {',
    '  const m = /([A-Za-z_]+)\\.traineddata(\\.gz)?$/.exec(String(url));',
    '  return realFetch(m && MAP[m[1]] ? MAP[m[1]] : url, opts);',
    '};',
    `importScripts(${JSON.stringify(abs(workerUrl))});`,
  ].join('\n');
  return URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
}

export interface OcrEngine {
  worker: Worker;
  /** current page progress 0..1, reported while `recognize` runs */
  onProgress: (cb: ((p: number) => void) | null) => void;
  terminate: () => Promise<void>;
}

export async function startEngine(lang: OcrLang): Promise<OcrEngine> {
  const blobUrl = wrapperWorkerUrl();
  let listener: ((p: number) => void) | null = null;
  const worker = await createWorker(lang, OEM.LSTM_ONLY, {
    workerPath: blobUrl,
    workerBlobURL: false,
    corePath: abs(coreUrl),
    // Never actually requested: the wrapper above redirects it to the bundled files.
    langPath: abs('ocr-lang'),
    gzip: true,
    cacheMethod: 'none',
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'recognizing text') listener?.(m.progress);
    },
  });
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.AUTO,
    user_defined_dpi: '300',
  });
  return {
    worker,
    onProgress: (cb) => (listener = cb),
    terminate: async () => {
      await worker.terminate();
      URL.revokeObjectURL(blobUrl);
    },
  };
}

export interface OcrWord {
  text: string;
  confidence: number;
  /** image pixels, y down */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** baseline y at x0 and at x1 (image pixels) */
  by0: number;
  by1: number;
  /** height of the text line in image pixels (ascender to descender) */
  lineHeight: number;
  /** last word of its line */
  eol: boolean;
}

interface RawBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface RawLine {
  bbox: RawBox;
  baseline?: RawBox & { has_baseline?: boolean };
  rowAttributes?: { rowHeight?: number; ascenders?: number; descenders?: number };
  words: { text: string; confidence: number; bbox: RawBox }[];
}

/** Flattens tesseract's block tree into words with the geometry needed for a text layer. */
export function wordsOf(blocks: unknown): OcrWord[] {
  const out: OcrWord[] = [];
  for (const b of (blocks as { paragraphs: { lines: RawLine[] }[] }[] | null) ?? []) {
    for (const p of b.paragraphs ?? []) {
      for (const line of p.lines ?? []) {
        const words = (line.words ?? []).filter((w) => w.text.trim() && w.confidence >= 20);
        const lb = line.bbox;
        const bl = line.baseline;
        const useBase = bl && bl.has_baseline !== false && bl.x1 > bl.x0;
        const baseAt = (x: number, fallback: number) =>
          useBase ? bl!.y0 + ((bl!.y1 - bl!.y0) * (x - bl!.x0)) / (bl!.x1 - bl!.x0) : fallback;
        const rowH = line.rowAttributes?.rowHeight ?? 0;
        const lineHeight = rowH > 0 ? rowH : lb.y1 - lb.y0;
        words.forEach((w, i) => {
          out.push({
            text: w.text.trim(),
            confidence: w.confidence,
            x0: w.bbox.x0,
            y0: w.bbox.y0,
            x1: w.bbox.x1,
            y1: w.bbox.y1,
            by0: baseAt(w.bbox.x0, w.bbox.y1),
            by1: baseAt(w.bbox.x1, w.bbox.y1),
            lineHeight,
            eol: i === words.length - 1,
          });
        });
      }
    }
  }
  return out;
}

