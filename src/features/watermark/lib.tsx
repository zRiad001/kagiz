// Parts shared by the whole-document tools (watermark, header and footer, background,
// crop, resize, flatten...). Lives in this folder because each tool owns only its own folder.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  PDFArray,
  PDFDocument,
  concatTransformationMatrix,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  type PDFFont,
  type PDFPage,
} from '@cantoo/pdf-lib';
// @ts-ignore the package ships a default export that its typings do not declare
import fontkit from '@pdf-lib/fontkit';
import notoUrl from '@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf?url';
import { openPdf } from '../../engine/pdfjs';
import { Field, Slider, Swatches, TextInput, currentPdfBytes, parsePageRange, renderProxy, state, targetPages } from '../app';
import { pagesWord, toRangeText } from '../split/ranges';
import './tools.css';

/* ---------- colour ---------- */

export function colorOf(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/* ---------- font ---------- */

let notoBytes: Promise<Uint8Array> | null = null;

/**
 * Two problems with subsetting through `@pdf-lib/fontkit` under pdf-lib 2.x:
 * 1. pdf-lib asks the subsetter for a synchronous `encode()`, which the package only offers in a
 *    streaming form that crashes when called that way. Hiding `encode` makes pdf-lib use the
 *    streaming `encodeStream()`, which works.
 * 2. The subsetter writes glyph outlines of odd length one after another, but the short glyph
 *    index it picks only stores even offsets, so every glyph after an odd one is read from the
 *    wrong place and letters go missing. Padding each outline to an even length fixes that.
 */
const kit = {
  create: (bytes: Uint8Array, name?: string) => {
    const font = fontkit.create(bytes, name);
    const make = font.createSubset.bind(font);
    font.createSubset = () => {
      const sub = make() as unknown as { _addGlyph(gid: number): number; glyf: { length: number; constructor: { alloc(n: number): unknown; concat(l: unknown[]): unknown } }[]; offset: number };
      const add = sub._addGlyph.bind(sub);
      sub._addGlyph = (gid: number) => {
        const result = add(gid);
        const at = sub.glyf.length - 1;
        const outline = sub.glyf[at];
        if (outline.length % 2) {
          const B = outline.constructor;
          sub.glyf[at] = B.concat([outline, B.alloc(1)]) as (typeof sub.glyf)[number];
          sub.offset += 1;
        }
        return result;
      };
      return new Proxy(sub as object, {
        get: (target, key) => {
          if (key === 'encode') return undefined;
          const v = (target as Record<string | symbol, unknown>)[key];
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      }) as never;
    };
    return font;
  },
};

/** Noto Sans, embedded as a subset: covers Latin, Cyrillic and Greek, so non-English text works. */
export async function embedNoto(doc: PDFDocument): Promise<PDFFont> {
  notoBytes ??= fetch(notoUrl)
    .then((r) => r.arrayBuffer())
    .then((b) => new Uint8Array(b));
  doc.registerFontkit(kit);
  return doc.embedFont(await notoBytes, { subset: true });
}

/* ---------- drawing on a page the way the user sees it ---------- */

/**
 * Draws on `page` in "as displayed" coordinates: origin at the bottom-left corner of the
 * visible area (the crop box), x to the right, y up, whatever the page's own rotation is.
 * `where` puts the drawing in front of or behind the existing content.
 */
export function overlay(page: PDFPage, where: 'front' | 'back', draw: (width: number, height: number) => void) {
  const box = page.getCropBox();
  const rot = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
  const W = box.width;
  const H = box.height;
  const m = rot === 90 ? [0, 1, -1, 0, W, 0] : rot === 180 ? [-1, 0, 0, -1, W, H] : rot === 270 ? [0, -1, 1, 0, 0, H] : [1, 0, 0, 1, 0, 0];
  const sideways = rot % 180 !== 0;
  const node = page.node;
  node.normalize();
  if (where === 'front') {
    // keep whatever state the old content leaves behind from leaking into ours
    const ctx = page.doc.context;
    node.wrapContentStreams(ctx.register(ctx.stream('q\n')), ctx.register(ctx.stream('Q\n')));
  }
  (page as unknown as { getContentStream(useExisting: boolean): unknown }).getContentStream(false);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(m[0], m[1], m[2], m[3], m[4] + box.x, m[5] + box.y));
  draw(sideways ? H : W, sideways ? W : H);
  page.pushOperators(popGraphicsState());
  if (where === 'back') {
    const contents = node.Contents();
    if (contents instanceof PDFArray && contents.size() > 1) {
      const mine = contents.get(contents.size() - 1);
      contents.remove(contents.size() - 1);
      contents.insert(0, mine);
    }
  }
}

/** Where an item of size w x h, rotated by `deg` degrees about its centre, must start so that its centre lands on (cx, cy). */
export function originFor(cx: number, cy: number, w: number, h: number, deg: number) {
  const t = (deg * Math.PI) / 180;
  return { x: cx - ((w / 2) * Math.cos(t) - (h / 2) * Math.sin(t)), y: cy - ((w / 2) * Math.sin(t) + (h / 2) * Math.cos(t)) };
}

/** Width and height of the box that holds a w x h rectangle turned by `deg` degrees. */
export function turnedBox(w: number, h: number, deg: number) {
  const t = (Math.abs(deg) * Math.PI) / 180;
  return { w: w * Math.cos(t) + h * Math.sin(t), h: w * Math.sin(t) + h * Math.cos(t) };
}

/** 'png' | 'jpg' by looking at the first bytes, or null. */
export function imageKind(bytes: Uint8Array): 'png' | 'jpg' | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  return null;
}

export const IMAGE_KIND = { description: 'Image (PNG or JPG)', extensions: ['png', 'jpg', 'jpeg'] };

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/* ---------- small form parts ---------- */

/** Pages selected in the organiser as range text ("1-3, 5"), or '' (= all pages) when none are. */
export function selectedRangeText(): string {
  const s = state();
  return s.selected.length ? toRangeText(targetPages()) : '';
}

/** The one way a dialog asks for pages: a single text box, empty = all pages. */
export function RangeField({ value, onChange, count, label = 'Pages', hint }: { value: string; onChange: (v: string) => void; count: number; label?: string; hint?: string }) {
  const parsed = parsePageRange(value, count);
  const ok = parsed !== null;
  const text = !ok
    ? `Use page numbers from 1 to ${count}, for example 1-3, 5, 8-`
    : value.trim()
      ? (hint ?? `${pagesWord(parsed.length)} of ${count}`)
      : 'Empty means all pages';
  return (
    <Field label={label} hint={text}>
      <TextInput value={value} onChange={onChange} placeholder="e.g. 1-3, 5, 8-" invalid={!ok} />
    </Field>
  );
}

export function SliderField({ label, value, onChange, min, max, unit, step = 1 }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; unit: string; step?: number }) {
  return (
    <Field label={label}>
      <Slider label={label} value={value} onChange={onChange} min={min} max={max} step={step} />
      <span className="dt-val">
        {value}
        {unit}
      </span>
    </Field>
  );
}

/**
 * Like the kit's NumberInput, but accepts any decimal: the kit's box only accepts whole steps
 * (19.1 would make the form refuse to submit).
 */
export function Num({ value, onChange, unit, min, max, label }: { value: number; onChange: (v: number) => void; unit?: string; min?: number; max?: number; label?: string }) {
  return (
    <span className="number">
      <input
        className="input"
        type="number"
        step="any"
        aria-label={label}
        value={Number.isFinite(value) ? value : ''}
        min={min}
        max={max}
        onChange={(e) => {
          const v = e.target.valueAsNumber;
          if (Number.isFinite(v)) onChange(v);
        }}
      />
      {unit && <span className="number-unit">{unit}</span>}
    </span>
  );
}

/** A number box with its label above it: for rows of related values (margins). */
export function Mini({ label, value, onChange, unit = 'mm', min = 0, max }: { label: string; value: number; onChange: (v: number) => void; unit?: string; min?: number; max?: number }) {
  return (
    <label className="dt-mini">
      <span>{label}</span>
      <Num value={value} onChange={onChange} unit={unit} min={min} max={max} />
    </label>
  );
}

const PALETTE = ['#191d1c', '#7a8480', '#b3261e', '#c2570c', '#1d6b3a', '#1b5fa8', '#6b3fa0'];

export function ColorField({ label = 'Colour', value, onChange, colors = PALETTE }: { label?: string; value: string; onChange: (v: string) => void; colors?: string[] }) {
  return (
    <Field label={label}>
      <Swatches label={label} value={value} onChange={onChange} colors={colors} />
      <input type="color" className="dt-color" aria-label={`${label}: custom`} title="Custom colour" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

/* ---------- live preview ---------- */

const singlePages = new Map<string, Promise<Uint8Array>>();

/** A PDF holding only page `index` of the document as it is now (cached per document state). */
async function singlePage(index: number, stamp: string): Promise<Uint8Array> {
  const key = `${stamp}:${index}`;
  let p = singlePages.get(key);
  if (!p) {
    singlePages.clear();
    p = (async () => {
      const doc = await PDFDocument.load(await currentPdfBytes(), { ignoreEncryption: true });
      for (let i = doc.getPageCount() - 1; i >= 0; i--) if (i !== index) doc.removePage(i);
      return doc.save();
    })();
    singlePages.set(key, p);
  }
  return p;
}

/**
 * Shows page `index` with `build` applied to a throw-away copy, using exactly the code
 * that the real action uses, so what you see is what you get.
 */
export function PagePreview({ index, build, deps, caption }: { index: number; build: (doc: PDFDocument, realIndex: number) => void | Promise<void>; deps: unknown[]; caption?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const seq = useRef(0);
  const stamp = useRef(String(Math.random()));
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    const mine = ++seq.current;
    setBusy(true);
    const timer = setTimeout(async () => {
      try {
        const doc = await PDFDocument.load(await singlePage(index, stamp.current), { ignoreEncryption: true });
        await build(doc, index);
        const pdf = await openPdf(await doc.save());
        try {
          const proxy = await pdf.getPage(1);
          const w = proxy.getViewport({ scale: 1 }).width;
          const shot = await renderProxy(proxy, (230 * Math.max(2, window.devicePixelRatio || 1)) / w);
          if (mine !== seq.current || !canvas.current) return;
          const c = canvas.current;
          c.width = shot.width;
          c.height = shot.height;
          c.getContext('2d')!.drawImage(shot, 0, 0);
          setFailed(false);
        } finally {
          void pdf.loadingTask.destroy();
        }
      } catch (e) {
        console.error(e);
        if (mine === seq.current) setFailed(true);
      } finally {
        if (mine === seq.current) setBusy(false);
      }
    }, 220);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, ...deps]);

  return (
    <aside className="dt-preview" aria-label="Preview">
      <div className={`dt-sheet${busy ? ' is-busy' : ''}`}>
        <canvas ref={canvas} width={230} height={325} />
        {failed && <p className="dt-fail">The preview could not be drawn. The result will still be applied.</p>}
      </div>
      <span className="dt-cap">{caption ?? `Page ${index + 1}`}</span>
    </aside>
  );
}

/** Dialog body with the form on the left and the preview on the right. */
export function Split({ children, preview }: { children: ReactNode; preview: ReactNode }) {
  return (
    <div className="dt-split">
      <div className="dt-form">{children}</div>
      {preview}
    </div>
  );
}
