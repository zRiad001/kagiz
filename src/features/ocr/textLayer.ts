// Writes recognised words into a page as invisible text (rendering mode 3), each word
// stretched over the box where it was seen, so search and selection line up with the image.
import {
  PDFDocument,
  PDFFont,
  PDFPage,
  beginText,
  endText,
  popGraphicsState,
  pushGraphicsState,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  showText,
  TextRenderingMode,
  type PDFOperator,
} from '@cantoo/pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import notoUrl from '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf?url';

/** One word in PDF user space of its page. */
export interface PlacedWord {
  text: string;
  /** start of the baseline */
  x: number;
  y: number;
  /** unit vector of the writing direction */
  ux: number;
  uy: number;
  /** length of the word along the baseline, points */
  width: number;
  /** font size, points */
  size: number;
  /** a space follows (not the last word of its line) */
  space: boolean;
}

let fontBytes: Promise<ArrayBuffer> | null = null;

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * pdf-lib calls `subset.encode()` when a subset has one, expecting the bytes back. In
 * @pdf-lib/fontkit `encode` is the internal writer that needs a stream (only
 * `encodeStream()` is public), so subsetting crashes. Give each subset an `encode()`
 * that collects the stream instead; with a stream argument it still writes as before.
 */
const subsetSafeFontkit = {
  create(buf: Uint8Array, postscriptName?: string) {
    const font: any = (fontkit as any).create(buf, postscriptName);
    const make = font.createSubset.bind(font);
    font.createSubset = () => {
      const subset: any = make();
      const proto = Object.getPrototypeOf(subset);
      subset.encode = (stream?: unknown) =>
        stream
          ? proto.encode.call(subset, stream)
          : new Promise<Uint8Array>((resolve, reject) => {
              const parts: Uint8Array[] = [];
              const s = subset.encodeStream();
              s.on('data', (d: Uint8Array) => parts.push(d));
              s.on('error', reject);
              s.on('end', () => {
                const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
                let at = 0;
                for (const p of parts) {
                  out.set(p, at);
                  at += p.length;
                }
                resolve(out);
              });
            });
      return subset;
    };
    return font;
  },
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Noto Sans covers Latin including the Azerbaijani letters (ə ğ ı ş ç ö ü). */
export async function embedTextFont(doc: PDFDocument): Promise<PDFFont> {
  fontBytes ??= fetch(new URL(notoUrl, document.baseURI).href).then((r) => {
    if (!r.ok) throw new Error('the text font is missing from the app');
    return r.arrayBuffer();
  });
  doc.registerFontkit(subsetSafeFontkit as unknown as typeof fontkit);
  return doc.embedFont(await fontBytes, { subset: true });
}

const r = (n: number) => Math.round(n * 1000) / 1000;

export function writeInvisibleText(page: PDFPage, font: PDFFont, words: PlacedWord[]) {
  if (!words.length) return;
  // Existing content is wrapped in q/Q so its graphics state cannot leak into ours.
  page.node.normalize();
  const key = page.node.newFontDictionary(font.name, font.ref);
  const ops: PDFOperator[] = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)];
  let lastSize = -1;
  for (const w of words) {
    const natural = font.widthOfTextAtSize(w.text, w.size);
    if (!(natural > 0) || !(w.width > 0)) continue;
    const scale = Math.min(6, Math.max(0.15, w.width / natural));
    // Consecutive words never share a font size (a 0.001 pt nudge when they would): text
    // extractors such as pdf.js then keep every word as its own item, so search hits and
    // selections land on the exact word instead of being estimated across a whole line.
    let size = r(w.size);
    if (size === lastSize) size = r(size + 0.001);
    ops.push(setFontAndSize(key, size));
    lastSize = size;
    // Text matrix = horizontal scaling along the baseline, then rotation into place.
    ops.push(
      setTextMatrix(r(scale * w.ux), r(scale * w.uy), r(-w.uy), r(w.ux), r(w.x), r(w.y)),
      showText(font.encodeText(w.space ? `${w.text} ` : w.text)),
    );
  }
  ops.push(endText(), popGraphicsState());
  page.pushOperators(...ops);
}
