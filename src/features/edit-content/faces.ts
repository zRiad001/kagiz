// The four Noto Sans faces used for new and substituted text: loaded once, shown on
// screen under one CSS family (weight / style), measured and embedded (subset) the
// same way engine/fonts.ts does it for the regular face.
import fontkit from '@pdf-lib/fontkit';
import { CustomFontSubsetEmbedder, PDFFont, type PDFDocument } from '@cantoo/pdf-lib';
import regularUrl from '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf?url';
import boldUrl from '@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf?url';
import italicUrl from '@expo-google-fonts/noto-sans/400Regular_Italic/NotoSans_400Regular_Italic.ttf?url';
import boldItalicUrl from '@expo-google-fonts/noto-sans/700Bold_Italic/NotoSans_700Bold_Italic.ttf?url';
import { create } from 'zustand';

type FkFont = ReturnType<typeof fontkit.create>;

export type FaceId = 'regular' | 'bold' | 'italic' | 'boldItalic';

/** CSS family the edit boxes use. */
export const EDIT_FAMILY = 'Kagiz Edit Sans';

const URLS: Record<FaceId, string> = { regular: regularUrl, bold: boldUrl, italic: italicUrl, boldItalic: boldItalicUrl };
const CSS: Record<FaceId, { weight: string; style: string }> = {
  regular: { weight: '400', style: 'normal' },
  bold: { weight: '700', style: 'normal' },
  italic: { weight: '400', style: 'italic' },
  boldItalic: { weight: '700', style: 'italic' },
};

export const faceOf = (bold: boolean, italic: boolean): FaceId => (bold ? (italic ? 'boldItalic' : 'bold') : italic ? 'italic' : 'regular');

const loaded = new Map<FaceId, { font: FkFont; bytes: Uint8Array }>();
let loading: Promise<void> | null = null;

export const useFaces = create<{ ready: boolean }>(() => ({ ready: false }));

export function loadFaces(): Promise<void> {
  loading ??= (async () => {
    await Promise.all(
      (Object.keys(URLS) as FaceId[]).map(async (id) => {
        const bytes = new Uint8Array(await (await fetch(URLS[id])).arrayBuffer());
        loaded.set(id, { font: fontkit.create(bytes), bytes });
        try {
          const face = new FontFace(EDIT_FAMILY, bytes.slice().buffer, CSS[id]);
          await face.load();
          document.fonts.add(face);
        } catch (e) {
          console.error('edit font could not be registered for the screen', e);
        }
      }),
    );
    useFaces.setState({ ready: true });
  })().catch((e) => {
    loading = null;
    console.error('edit fonts could not be loaded', e);
  });
  return loading;
}

/** Ascent and natural line height as fractions of the font size (the same for all four faces). */
export function faceMetrics() {
  const f = loaded.get('regular')?.font;
  if (!f) return { asc: 1.069, desc: 0.293, lh: 1.362 };
  const upm = f.unitsPerEm;
  return { asc: f.ascent / upm, desc: -f.descent / upm, lh: (f.ascent - f.descent) / upm };
}

/** Width of one line in points. */
export function measureFace(face: FaceId, text: string, size: number): number {
  if (!text) return 0;
  const f = loaded.get(face)?.font ?? loaded.get('regular')?.font;
  if (!f) return text.length * size * 0.56;
  let w = 0;
  for (const g of f.layout(text).glyphs) w += g.advanceWidth;
  return (w / f.unitsPerEm) * size;
}

/** Characters the face has no glyph for. */
export function missingChars(face: FaceId, text: string): string[] {
  const f = loaded.get(face)?.font;
  if (!f) return [];
  const out = new Set<string>();
  for (const ch of text) if (!/\s/.test(ch) && !f.hasGlyphForCodePoint(ch.codePointAt(0)!)) out.add(ch);
  return [...out];
}

const embedded = new WeakMap<PDFDocument, Map<FaceId, PDFFont>>();

/** The face embedded into `doc` (once per document, subset to the glyphs used). */
export function embedFace(doc: PDFDocument, face: FaceId): PDFFont {
  let perDoc = embedded.get(doc);
  if (!perDoc) {
    perDoc = new Map();
    embedded.set(doc, perDoc);
  }
  const known = perDoc.get(face);
  if (known) return known;
  const src = loaded.get(face);
  if (!src) throw new Error('The fonts for new text are not loaded yet. Try again in a moment.');
  const Embedder = CustomFontSubsetEmbedder as unknown as new (f: FkFont, data: Uint8Array) => CustomFontSubsetEmbedder;
  // a fresh parse per document, see engine/fonts.ts: a shared fontkit font carries glyph
  // state from one document's subset into the next and breaks its text map
  const embedder = new Embedder(fontkit.create(src.bytes) as FkFont, src.bytes);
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
  // see engine/fonts.ts: glyphs must be padded to an even length for the short 'loca' table
  const addGlyph = real._addGlyph.bind(real);
  real._addGlyph = (gid) => {
    const id = addGlyph(gid);
    const last = real.glyf.length - 1;
    const buf = real.glyf[last];
    if (buf.length % 2) {
      const Ctor = buf.constructor as unknown as { alloc?: (n: number) => Uint8Array };
      const padded = Ctor.alloc ? Ctor.alloc(buf.length + 1) : new Uint8Array(buf.length + 1);
      padded.set(buf);
      real.glyf[last] = padded;
      real.offset += 1;
    }
    return id;
  };
  holder.subset = {
    includeGlyph: (g) => real.includeGlyph(g),
    encodeStream: () => real.encodeStream(),
    get cff() {
      return real.cff;
    },
  } as Subset;
  const pdfFont = PDFFont.of(doc.context.nextRef(), doc, embedder);
  (doc as unknown as { fonts: PDFFont[] }).fonts.push(pdfFont);
  perDoc.set(face, pdfFont);
  return pdfFont;
}
