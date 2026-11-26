import { useState } from 'react';
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, decodePDFRawStream, type PDFObject } from '@cantoo/pdf-lib';
import { Dialog, Field, NumberInput, Segmented, currentPdfBytes, notify, openDialog, state, withBusy } from '../app';
import { formatBytes } from '../watermark/lib';

interface Options {
  quality: number;
  dpi: number;
}

const PRESETS = {
  light: { quality: 85, dpi: 300 },
  balanced: { quality: 70, dpi: 150 },
  strong: { quality: 50, dpi: 96 },
} as const;
type Preset = keyof typeof PRESETS;

const N = (s: string) => PDFName.of(s);
const MIN_IMAGE_BYTES = 20_000;

let last: Options = { ...PRESETS.balanced };

const num = (doc: PDFDocument, v: PDFObject | undefined): number | undefined => {
  const x = doc.context.lookup(v);
  return x instanceof PDFNumber ? x.asNumber() : undefined;
};

/** Number of colour components of an image's colour space when we can handle it (1 or 3), else 0. */
function components(doc: PDFDocument, cs: PDFObject | undefined): number {
  const v = doc.context.lookup(cs);
  if (v instanceof PDFName) return v.decodeText() === 'DeviceRGB' ? 3 : v.decodeText() === 'DeviceGray' ? 1 : 0;
  if (v instanceof PDFArray && v.size() === 2 && doc.context.lookup(v.get(0)) === N('ICCBased')) {
    const icc = doc.context.lookup(v.get(1));
    const n = icc instanceof PDFRawStream ? num(doc, icc.dict.get(N('N'))) : undefined;
    return n === 1 || n === 3 ? n : 0;
  }
  return 0;
}

const filtersOf = (doc: PDFDocument, f: PDFObject | undefined): string[] => {
  const v = doc.context.lookup(f);
  if (!v) return [];
  if (v instanceof PDFName) return [v.decodeText()];
  if (v instanceof PDFArray) return v.asArray().map((x) => (doc.context.lookup(x) as PDFName).decodeText());
  return ['?'];
};

async function jpegOf(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', quality / 100));
  if (!blob) throw new Error('could not encode image');
  return new Uint8Array(await blob.arrayBuffer());
}

/** Re-encodes large images as JPEG at the given quality and maximum resolution. Returns how many were changed. */
async function shrinkImages(doc: PDFDocument, o: Options, progress: (t: string) => void): Promise<number> {
  const ctx = doc.context;

  // largest sheet each image is placed on, in inches: that is what its resolution is measured against
  const sheet = new Map<string, [number, number]>();
  for (const page of doc.getPages()) {
    const xo = page.node.Resources()?.lookupMaybe(N('XObject'), PDFDict);
    if (!xo) continue;
    const { width, height } = page.getCropBox();
    for (const [, ref] of xo.entries()) {
      if (!(ref instanceof PDFRef)) continue;
      const old = sheet.get(ref.toString());
      if (!old || width * height > old[0] * old[1] * 5184) sheet.set(ref.toString(), [width / 72, height / 72]);
    }
  }

  const images = ctx.enumerateIndirectObjects().filter((e): e is [PDFRef, PDFRawStream] => e[1] instanceof PDFRawStream && e[1].dict.lookup(N('Subtype')) === N('Image'));
  let changed = 0;
  for (const [n, [ref, stream]] of images.entries()) {
    const d = stream.dict;
    const w = num(doc, d.get(N('Width')));
    const h = num(doc, d.get(N('Height')));
    const old = stream.getContentsSize();
    if (!w || !h || old < MIN_IMAGE_BYTES) continue;
    const mask = d.lookup(N('ImageMask'));
    if ((mask instanceof PDFBool && mask.asBoolean()) || d.has(N('Mask')) || d.has(N('Decode'))) continue;
    if ((num(doc, d.get(N('BitsPerComponent'))) ?? 8) !== 8) continue;
    const comps = components(doc, d.get(N('ColorSpace')));
    const filters = filtersOf(doc, d.get(N('Filter')));
    if (!comps || filters.length > 1 || (filters.length === 1 && filters[0] !== 'DCTDecode' && filters[0] !== 'FlateDecode')) continue;
    progress(`Image ${n + 1} of ${images.length}`);

    try {
      let source: CanvasImageSource;
      if (filters[0] === 'DCTDecode') {
        source = await createImageBitmap(new Blob([stream.getContents() as BlobPart], { type: 'image/jpeg' }), { imageOrientation: 'none' });
      } else {
        const raw = decodePDFRawStream(stream).decode();
        if (raw.length !== w * h * comps) continue;
        const rgba = new Uint8ClampedArray(w * h * 4);
        for (let i = 0, p = 0; i < w * h; i++, p += comps) {
          rgba[i * 4] = raw[p];
          rgba[i * 4 + 1] = comps === 3 ? raw[p + 1] : raw[p];
          rgba[i * 4 + 2] = comps === 3 ? raw[p + 2] : raw[p];
          rgba[i * 4 + 3] = 255;
        }
        const full = document.createElement('canvas');
        full.width = w;
        full.height = h;
        full.getContext('2d')!.putImageData(new ImageData(rgba, w, h), 0, 0);
        source = full;
      }
      const sz = sheet.get(ref.toString());
      const now = sz ? Math.max(w / sz[0], h / sz[1]) : 0;
      const f = now > o.dpi ? o.dpi / now : 1;
      const nw = Math.max(1, Math.round(w * f));
      const nh = Math.max(1, Math.round(h * f));
      const canvas = document.createElement('canvas');
      canvas.width = nw;
      canvas.height = nh;
      const g = canvas.getContext('2d', { alpha: false })!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, nw, nh);
      g.imageSmoothingQuality = 'high';
      g.drawImage(source, 0, 0, nw, nh);
      if ('close' in source) source.close();
      const bytes = await jpegOf(canvas, o.quality);
      if (bytes.length > old * 0.9) continue;

      const nd = ctx.obj({ Type: 'XObject', Subtype: 'Image', Width: nw, Height: nh, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode', Length: bytes.length });
      const soft = d.get(N('SMask'));
      if (soft) nd.set(N('SMask'), soft);
      ctx.assign(ref, PDFRawStream.of(nd, bytes));
      changed++;
    } catch (e) {
      console.warn('image left as it was', e);
    }
  }
  return changed;
}

function OptimizeDialog({ size, close }: { size: number; close: (o?: Options) => void }) {
  const [o, setO] = useState(last);
  const active = (Object.keys(PRESETS) as Preset[]).find((k) => PRESETS[k].quality === o.quality && PRESETS[k].dpi === o.dpi);
  const ready = o.quality >= 10 && o.quality <= 100 && o.dpi >= 36 && o.dpi <= 600;
  return (
    <Dialog
      title="Reduce file size"
      width={460}
      onClose={() => close()}
      onSubmit={() => {
        last = o;
        close(o);
      }}
      submitLabel="Reduce file size"
      submitDisabled={!ready}
    >
      <Field label="Current size">
        <strong>{formatBytes(size)}</strong>
      </Field>
      <Field label="Compression">
        <Segmented
          label="Compression level"
          value={(active ?? '') as Preset}
          onChange={(k) => setO({ ...PRESETS[k] })}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'balanced', label: 'Balanced' },
            { value: 'strong', label: 'Strong' },
          ]}
        />
      </Field>
      <Field label="Image quality" hint="Lower is smaller, with more visible loss">
        <NumberInput value={o.quality} onChange={(v) => setO({ ...o, quality: Math.round(v) })} min={10} max={100} unit="%" />
      </Field>
      <Field label="Image detail" hint="Larger images are scaled down to this many dots per inch">
        <NumberInput value={o.dpi} onChange={(v) => setO({ ...o, dpi: Math.round(v) })} min={36} max={600} unit="dpi" />
      </Field>
      <p className="dt-note">Text and drawings are not changed. Large images are saved again as JPEG. If the result is not smaller, your file stays as it is.</p>
    </Dialog>
  );
}

export async function reduceFileSize() {
  const before = await withBusy('Measuring the file', async () => (await currentPdfBytes()).length);
  if (before === undefined) return;
  const o = await openDialog<Options>((close) => <OptimizeDialog size={before} close={close} />);
  if (!o) return;
  const result = await withBusy('Reducing file size', async (progress) => {
    const doc = await PDFDocument.load(await currentPdfBytes(), { ignoreEncryption: true, updateMetadata: false });
    const changed = await shrinkImages(doc, o, progress);
    progress('Saving');
    return { bytes: await doc.save({ useObjectStreams: true }), changed };
  });
  if (!result) return;
  if (result.bytes.length >= before) return notify(`The file could not be made smaller, so it was left as it is (${formatBytes(before)})`);
  await state().replaceDocument(result.bytes);
  notify(`File size reduced: ${formatBytes(before)} → ${formatBytes(result.bytes.length)}`);
}
