// The font of text boxes and callouts: Noto Sans, so Azerbaijani, Turkish, Cyrillic,
// Greek and Vietnamese text all work. The same font file measures the text on
// screen and in the saved PDF, so line breaks and box sizes match exactly.
import fontkit from '@pdf-lib/fontkit';
import { CustomFontSubsetEmbedder, PDFFont, StandardFonts, type PDFDocument } from '@cantoo/pdf-lib';
import notoUrl from '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf?url';
import { create } from 'zustand';
import { boxAt, frameOf, fromFrame, MIN_TEXT_WIDTH, type Annot } from '../annot';

type FkFont = ReturnType<typeof fontkit.create>;

/** CSS family name the screen uses for annotation text. */
export const FONT_FAMILY = 'Kagiz Noto';

/** Inner padding of a text box, in points. */
export const PAD = 3;

let font: FkFont | null = null;
let fontBytes: Uint8Array | null = null;
let loading: Promise<void> | null = null;

/** `ready` flips once the font is measured and usable on screen. */
export const useFont = create<{ ready: boolean }>(() => ({ ready: false }));

export function loadFont(): Promise<void> {
  loading ??= (async () => {
    const bytes = new Uint8Array(await (await fetch(notoUrl)).arrayBuffer());
    font = fontkit.create(bytes);
    fontBytes = bytes;
    try {
      const face = new FontFace(FONT_FAMILY, bytes.slice().buffer);
      await face.load();
      document.fonts.add(face);
    } catch (e) {
      console.error('annotation font could not be registered for the screen', e);
    }
    useFont.setState({ ready: true });
  })().catch((e) => {
    loading = null;
    console.error('annotation font could not be loaded', e);
  });
  return loading;
}

// Not loaded at startup: the store asks for it when a text tool or a text annotation
// appears, and saving waits for it (see src/store.ts and src/engine/export.ts).

/** Ascent and line height as fractions of the font size. */
export function metrics() {
  if (!font) return { asc: 1.069, lh: 1.362 };
  const upm = font.unitsPerEm;
  return { asc: font.ascent / upm, lh: (font.ascent - font.descent) / upm };
}

/** Width of one line of text in points (advance widths, exactly as the PDF draws it). */
export function measure(text: string, size: number): number {
  if (!text) return 0;
  if (!font) return text.length * size * 0.56;
  let w = 0;
  for (const g of font.layout(text).glyphs) w += g.advanceWidth;
  return (w / font.unitsPerEm) * size;
}

/** Splits text into lines: at every newline, and at word ends when `maxWidth` is given. */
export function layout(text: string, size: number, maxWidth?: number): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    if (maxWidth === undefined || measure(para, size) <= maxWidth) {
      out.push(para);
      continue;
    }
    // greedy word wrap; spaces stay with the word before them, a word longer than a line is cut
    const fits = (s: string) => measure(s.trimEnd(), size) <= maxWidth;
    const words = para.match(/\S+\s*|\s+/g) ?? [''];
    let line = '';
    // starts a new line with `word`, cutting it when it is longer than a line
    const begin = (word: string) => {
      line = '';
      for (const ch of word) {
        if (line && !fits(line + ch)) {
          out.push(line);
          line = '';
        }
        line += ch;
      }
    };
    for (const word of words) {
      if (!line) begin(word);
      else if (fits(line + word)) line += word;
      else {
        out.push(line.trimEnd());
        begin(word);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** The lines of a text box as they are drawn, and the metrics used. */
export function textLines(a: Annot) {
  const size = a.size ?? 12;
  const f = frameOf(a.box ?? [0, 0, 0, 0], a.rot);
  const lines = layout(a.text ?? '', size, a.wrap ? Math.max(4, f.tw - 2 * PAD) : undefined);
  const m = metrics();
  return { lines, size, asc: m.asc * size, lh: m.lh * size, frame: f };
}

/**
 * Resizes a text box or callout frame to its text: the upper left corner stays,
 * the width follows the longest line (or stays, when the user set it), the height
 * follows the number of lines.
 */
export function fitText(a: Annot): Annot {
  if (!a.box) return a;
  const { lines, size, lh, frame } = textLines(a);
  const longest = Math.max(0, ...lines.map((l) => measure(l, size)));
  const tw = a.wrap ? Math.max(MIN_TEXT_WIDTH, frame.tw) : Math.max(size * 1.2, longest + 2 * PAD);
  const th = lines.length * lh + 2 * PAD;
  const [ax, ay] = fromFrame(frame, 0, frame.th);
  return { ...a, box: boxAt(ax, ay, tw, th, a.rot) };
}

const embedded = new WeakMap<PDFDocument, PDFFont>();

/**
 * Noto Sans embedded into `doc` (once per document, subset to the glyphs used).
 * Synchronous on purpose: annotations are written while the document is being built.
 * Falls back to Helvetica when the font file could not be loaded.
 */
export function embedTextFont(doc: PDFDocument): { font: PDFFont; unicode: boolean } {
  const known = embedded.get(doc);
  if (known) return { font: known, unicode: true };
  if (!font || !fontBytes) return { font: doc.embedStandardFont(StandardFonts.Helvetica), unicode: false };
  // what PDFDocument.embedFont(bytes, { subset: true }) does, minus its async font parsing
  const Embedder = CustomFontSubsetEmbedder as unknown as new (f: FkFont, data: Uint8Array) => CustomFontSubsetEmbedder;
  // A fresh parse per document: fontkit keeps glyph objects on the font, and a subset
  // that drew a composite letter (ö, ü, ç, ğ, ş) in one document left the next
  // document with a wrong text map for the plain letters (the text looked right but
  // could not be searched or copied). The shared `font` is for measuring only.
  const embedder = new Embedder(fontkit.create(fontBytes) as FkFont, fontBytes);
  type Subset = {
    includeGlyph: (g: unknown) => number;
    encodeStream: () => unknown;
    cff?: boolean;
    glyf: Uint8Array[];
    offset: number;
    _addGlyph: (gid: number) => number;
  };
  const holder = embedder as unknown as { subset: Subset };
  const real = holder.subset;
  // @pdf-lib/fontkit writes a short 'loca' table (offsets / 2) for small fonts but does
  // not pad glyphs to an even length, so every glyph after an odd-sized one would be
  // read from the wrong place. Pad each glyph.
  const addGlyph = real._addGlyph.bind(real);
  real._addGlyph = (gid) => {
    const id = addGlyph(gid);
    const last = real.glyf.length - 1;
    const buf = real.glyf[last];
    if (buf.length % 2) {
      // same class as the glyph data (fontkit's Buffer), the stream only accepts that
      const Ctor = buf.constructor as unknown as { alloc?: (n: number) => Uint8Array };
      const padded = Ctor.alloc ? Ctor.alloc(buf.length + 1) : new Uint8Array(buf.length + 1);
      padded.set(buf);
      real.glyf[last] = padded;
      real.offset += 1;
    }
    return id;
  };
  // @cantoo/pdf-lib calls subset.encode() when it exists (its own fontkit fork has a
  // synchronous one); @pdf-lib/fontkit's encode(stream) is internal, so hand it a
  // view of the subset that only offers the stream API it really supports.
  holder.subset = {
    includeGlyph: (g) => real.includeGlyph(g),
    encodeStream: () => real.encodeStream(),
    get cff() {
      return real.cff;
    },
  } as Subset;
  const pdfFont = PDFFont.of(doc.context.nextRef(), doc, embedder);
  (doc as unknown as { fonts: PDFFont[] }).fonts.push(pdfFont);
  embedded.set(doc, pdfFont);
  return { font: pdfFont, unicode: true };
}

/**
 * A Unicode font for any feature that draws text into a PDF: Noto Sans (Latin with
 * Azerbaijani and Turkish letters, Cyrillic, Greek, Vietnamese), embedded into `doc`
 * once and subset to the glyphs actually drawn, so a few words cost a few kilobytes
 * instead of the whole 630 KB file.
 *
 * Use it instead of `doc.embedFont(bytes, { subset: true })`: with @cantoo/pdf-lib and
 * @pdf-lib/fontkit that call crashes while writing or loses glyphs. This one works
 * around both bugs. No `registerFontkit` call is needed.
 *
 *   const font = await embedUnicodeFont(doc);
 *   page.drawText('Rəşad Ğİ Привет', { x: 40, y: 700, size: 12, font });
 *
 * The returned font is shared by everything drawn into the same document (text boxes
 * included). Throws when the font file could not be loaded.
 */
export async function embedUnicodeFont(doc: PDFDocument): Promise<PDFFont> {
  await loadFont();
  const { font: pdfFont, unicode } = embedTextFont(doc);
  if (!unicode) throw new Error('The Unicode font could not be loaded.');
  return pdfFont;
}
