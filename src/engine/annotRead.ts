// Opening side of annotWrite.ts: annotations that this app wrote into a file are
// lifted back out when the file is opened, so they are editable again instead of
// being frozen into the page. The store calls this for every PDF it loads.
//
// Each annotation we write carries /T (Kagiz), /NM and /KagizData, a small stream
// with the annotation's own description (see StoredAnnot). Reading that back gives
// the exact annotation; an image's pixels come from its appearance XObject.
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { newId, type Annot, type AnnotKind, type StampImage } from '../annot';
import { DATA_KEY, DATA_TYPE, DATA_VERSION, decodePng, encodePng, type Pixels, type StoredAnnot } from './annotWrite';

export interface Extracted {
  /** the file without the annotations that were lifted out (the same array when nothing was) */
  bytes: Uint8Array;
  /** what was lifted out, by zero-based page index of the file */
  found: { page: number; annot: Omit<Annot, 'pageKey'> }[];
}

const KINDS: AnnotKind[] = [
  'highlight',
  'underline',
  'strike',
  'ink',
  'rect',
  'ellipse',
  'cloud',
  'polygon',
  'line',
  'arrow',
  'polyline',
  'text',
  'callout',
  'note',
  'stamp',
];

const N = (s: string) => PDFName.of(s);

/** True when `bytes` contains `needle` (ASCII). Stream dictionaries are never compressed, so the marker is findable. */
function contains(bytes: Uint8Array, needle: string): boolean {
  const pat = Array.from(needle, (c) => c.charCodeAt(0));
  const first = pat[0];
  const end = bytes.length - pat.length;
  outer: for (let i = bytes.indexOf(first); i >= 0 && i <= end; i = bytes.indexOf(first, i + 1)) {
    for (let j = 1; j < pat.length; j++) if (bytes[i + j] !== pat[j]) continue outer;
    return true;
  }
  return false;
}

const textOf = (o: PDFObject | undefined): string | undefined =>
  o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : undefined;

const isNums = (v: unknown, min = 0): v is number[] =>
  Array.isArray(v) && v.length >= min && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** The geometry a kind needs, present and made of numbers. */
function wellFormed(a: StoredAnnot['a']): boolean {
  if (!KINDS.includes(a.kind) || typeof a.color !== 'string' || typeof a.width !== 'number') return false;
  switch (a.kind) {
    case 'highlight':
    case 'underline':
    case 'strike':
      return Array.isArray(a.quads) && a.quads.length > 0 && a.quads.every((q) => isNums(q, 8));
    case 'ink':
      return Array.isArray(a.paths) && a.paths.length > 0 && a.paths.every((p) => isNums(p, 2));
    case 'rect':
    case 'ellipse':
    case 'cloud':
    case 'line':
    case 'arrow':
    case 'polyline':
      return isNums(a.pts, 4);
    case 'polygon':
      return isNums(a.pts, 6);
    case 'text':
    case 'note':
      return isNums(a.box, 4) && typeof (a.text ?? '') === 'string';
    case 'callout':
      return isNums(a.box, 4) && isNums(a.pts, 2);
    case 'stamp':
      return isNums(a.box, 4) && (!!a.image || (!!a.art && isNums([a.art.w, a.art.h], 2) && Array.isArray(a.art.paths)));
  }
  return false;
}

function streamBytes(s: PDFStream): Uint8Array {
  return s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents();
}

/** The picture of a stamp, read back from its appearance (Resources /XObject /Im0). Null when it is not one we can reproduce. */
function readImage(doc: PDFDocument, annot: PDFDict, type: 'png' | 'jpeg'): StampImage | null {
  const ap = annot.lookup(N('AP'));
  const normal = ap instanceof PDFDict ? ap.lookup(N('N')) : undefined;
  if (!(normal instanceof PDFStream)) return null;
  const res = normal.dict.lookup(N('Resources'));
  const xo = res instanceof PDFDict ? res.lookup(N('XObject')) : undefined;
  const img = xo instanceof PDFDict ? xo.lookup(N('Im0')) : undefined;
  if (!(img instanceof PDFRawStream)) return null;
  const d = img.dict;
  const filter = d.lookup(N('Filter'));
  const filterName = filter instanceof PDFArray ? (filter.size() === 1 ? filter.lookup(0) : undefined) : filter;
  const width = (d.lookup(N('Width')) as PDFNumber | undefined)?.asNumber?.();
  const height = (d.lookup(N('Height')) as PDFNumber | undefined)?.asNumber?.();
  const bpc = (d.lookup(N('BitsPerComponent')) as PDFNumber | undefined)?.asNumber?.();
  const space = d.lookup(N('ColorSpace'));
  if (!width || !height) return null;
  if (filterName === N('DCTDecode')) {
    return { bytes: img.contents.slice(), type: 'jpeg' };
  }
  // pixels we wrote ourselves: 8-bit RGB (or grey), optional 8-bit grey soft mask
  if (bpc !== 8 || (space !== N('DeviceRGB') && space !== N('DeviceGray')) || d.has(N('DecodeParms')) || d.has(N('Decode'))) return null;
  if (filterName !== undefined && filterName !== N('FlateDecode')) return null;
  let rgb = streamBytes(img);
  const count = width * height;
  if (space === N('DeviceGray')) {
    if (rgb.length < count) return null;
    const out = new Uint8Array(count * 3);
    for (let i = 0; i < count; i++) out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = rgb[i];
    rgb = out;
  }
  if (rgb.length < count * 3) return null;
  const px: Pixels = { width, height, rgb: rgb.subarray(0, count * 3) };
  const sm = d.lookup(N('SMask'));
  if (sm instanceof PDFRawStream) {
    const sd = sm.dict;
    const sw = (sd.lookup(N('Width')) as PDFNumber | undefined)?.asNumber?.();
    const sh = (sd.lookup(N('Height')) as PDFNumber | undefined)?.asNumber?.();
    const sb = (sd.lookup(N('BitsPerComponent')) as PDFNumber | undefined)?.asNumber?.();
    const sf = sd.lookup(N('Filter'));
    if (sw !== width || sh !== height || sb !== 8 || sd.has(N('DecodeParms')) || sd.has(N('Matte'))) return null;
    if (sf !== undefined && sf !== N('FlateDecode')) return null;
    const alpha = streamBytes(sm);
    if (alpha.length < count) return null;
    px.alpha = alpha.subarray(0, count);
  } else if (sm !== undefined) {
    return null;
  }
  void type; // a PNG we wrote as pixels comes back as a PNG; the original encoding is not kept
  return { bytes: encodePng(px), type: 'png' };
}

/** Reads one annotation we wrote. Null whenever anything is missing, unexpected or changed by another program. */
function lift(doc: PDFDocument, dict: PDFDict): Omit<Annot, 'pageKey'> | null {
  if (textOf(dict.lookup(N('T'))) !== 'Kagiz') return null;
  if (!textOf(dict.lookup(N('NM')))) return null;
  const data = dict.lookup(N(DATA_KEY));
  if (!(data instanceof PDFStream) || data.dict.lookup(N('Type')) !== N(DATA_TYPE)) return null;
  // replies and structure (accessibility tags) refer to the annotation: keep it where it is
  if (dict.has(N('IRT')) || dict.has(N('StructParent'))) return null;
  let stored: StoredAnnot;
  try {
    stored = JSON.parse(new TextDecoder().decode(streamBytes(data)));
  } catch {
    return null;
  }
  if (!stored || stored.v !== DATA_VERSION || !stored.a || !isNums(stored.rect, 4) || !wellFormed(stored.a)) return null;
  // another program moved or resized it: what we stored no longer describes it
  const rect = dict.lookup(N('Rect'));
  if (!(rect instanceof PDFArray) || rect.size() !== 4) return null;
  const now = rect.asArray().map((o) => (o instanceof PDFNumber ? o.asNumber() : NaN));
  if (now.some((v, i) => !(Math.abs(v - stored.rect[i]) < 0.02))) return null;
  // ... or edited its text
  const { image, ...rest } = stored.a;
  if (rest.kind === 'text' || rest.kind === 'callout' || rest.kind === 'note') {
    if ((textOf(dict.lookup(N('Contents'))) ?? '') !== (rest.text ?? '')) return null;
  }
  const annot: Omit<Annot, 'pageKey'> = { ...rest, id: newId() };
  // the excerpt is only a label: drop anything that is not a short string
  if (annot.excerpt !== undefined && (typeof annot.excerpt !== 'string' || annot.excerpt.length > 400)) delete annot.excerpt;
  if (image) {
    const img = readImage(doc, dict, image.type);
    if (!img) return null;
    annot.image = img;
  } else if (rest.kind === 'stamp' && !rest.art) {
    return null;
  }
  return annot;
}

/** Drops every object that nothing refers to any more (the lifted annotations, their appearances, a font only they used). */
function collectGarbage(doc: PDFDocument) {
  const ctx = doc.context;
  const seen = new Set<string>();
  const stack: PDFObject[] = [];
  const t = ctx.trailerInfo;
  for (const o of [t.Root, t.Info, t.Encrypt, t.ID]) if (o) stack.push(o as PDFObject);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) {
      const key = o.tag;
      if (seen.has(key)) continue;
      seen.add(key);
      const target = ctx.lookup(o);
      if (target) stack.push(target);
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) stack.push(v);
    } else if (o instanceof PDFArray) {
      for (const v of o.asArray()) stack.push(v);
    } else if (o instanceof PDFStream) {
      stack.push(o.dict);
    }
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.tag)) ctx.delete(ref);
}

/**
 * Must never lose anything: an annotation is removed from `bytes` only when it is
 * returned in `found`. Anything not fully understood stays in the file untouched.
 * Encrypted files are left alone.
 */
export async function extractAnnots(bytes: Uint8Array): Promise<Extracted> {
  const none = { bytes, found: [] };
  if (!contains(bytes, DATA_TYPE) || contains(bytes, '/Encrypt')) return none;
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  if (doc.isEncrypted) return none;
  const found: Extracted['found'] = [];
  doc.getPages().forEach((page, pi) => {
    const list = page.node.lookup(N('Annots'));
    if (!(list instanceof PDFArray)) return;
    const entries = list.asArray();
    const lifted = new Set<PDFObject>();
    entries.forEach((entry) => {
      const dict = entry instanceof PDFRef ? doc.context.lookup(entry) : entry;
      if (!(dict instanceof PDFDict)) return;
      let annot: Omit<Annot, 'pageKey'> | null = null;
      try {
        annot = lift(doc, dict);
      } catch (e) {
        console.warn('an annotation could not be read back; it stays in the page', e);
      }
      if (!annot) return;
      lifted.add(entry);
      found.push({ page: pi, annot });
    });
    if (!lifted.size) return;
    // a pop-up window that belongs to a lifted annotation goes with it
    const keep = entries.filter((entry) => {
      if (lifted.has(entry)) return false;
      const dict = entry instanceof PDFRef ? doc.context.lookup(entry) : entry;
      if (dict instanceof PDFDict && dict.lookup(N('Subtype')) === N('Popup')) {
        const parent = dict.get(N('Parent'));
        if (parent && lifted.has(parent)) return false;
      }
      return true;
    });
    if (keep.length) page.node.set(N('Annots'), doc.context.obj(keep));
    else page.node.delete(N('Annots'));
  });
  if (!found.length) return none;
  collectGarbage(doc);
  const out = await doc.save({ updateFieldAppearances: false, addDefaultPage: false });
  return { bytes: out, found };
}
