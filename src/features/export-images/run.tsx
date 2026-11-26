// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
// Export pages as images: PNG or JPG files of the pages, at a chosen resolution.
import { useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Feature } from '../api';
import {
  Dialog,
  Field,
  Segmented,
  Select,
  Slider,
  canvasToBytes,
  docBaseName,
  notify,
  openCurrentPdf,
  openDialog,
  parsePageRange,
  renderProxy,
  saveFile,
  saveFiles,
  state,
  targetPages,
  withBusy,
  type FileKind,
} from '../app';
import { toRangeText } from '../split/ranges';
import { RangeField } from '../watermark/lib';
import './export-images.css';

export type Format = 'png' | 'jpg';

export interface ImageExport {
  format: Format;
  dpi: number;
  /** 1-100, JPG only */
  quality: number;
  /** zero-based pages */
  pages: number[];
}

const MAX_SIDE = 16000;
const MAX_PIXELS = 180_000_000;

/** Pixels per point for a page, lowered when the image would be too large for the browser to draw. */
export function safeScale(dpi: number, w: number, h: number): number {
  let k = dpi / 72;
  k = Math.min(k, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_PIXELS / (w * h)));
  return k;
}

const KIND: Record<Format, FileKind> = {
  png: { description: 'PNG image', extensions: ['png'], mime: 'image/png' },
  jpg: { description: 'JPEG image', extensions: ['jpg'], mime: 'image/jpeg' },
};

/** Draws the pages of an open pdf.js document into image files. */
export async function renderToImages(
  pdf: PDFDocumentProxy,
  o: ImageExport,
  baseName: string,
  progress?: (text: string) => void,
): Promise<{ name: string; bytes: Uint8Array }[]> {
  const files: { name: string; bytes: Uint8Array }[] = [];
  const digits = String(pdf.numPages).length;
  for (let i = 0; i < o.pages.length; i++) {
    const n = o.pages[i];
    progress?.(`Page ${i + 1} of ${o.pages.length}`);
    const page = await pdf.getPage(n + 1);
    const vp = page.getViewport({ scale: 1 });
    const canvas = await renderProxy(page, safeScale(o.dpi, vp.width, vp.height));
    const bytes = await canvasToBytes(canvas, o.format === 'png' ? 'image/png' : 'image/jpeg', o.quality / 100);
    canvas.width = 0; // release the memory right away
    files.push({ name: `${baseName}-page-${String(n + 1).padStart(digits, '0')}.${o.format}`, bytes });
  }
  return files;
}

let last: Partial<{ format: Format; dpi: string; quality: number }> = {};

const DPIS = [
  { value: '72', label: '72 dpi, screen' },
  { value: '150', label: '150 dpi, good for most uses' },
  { value: '300', label: '300 dpi, print quality' },
  { value: '600', label: '600 dpi, very large files' },
];

function ExportDialog({ count, firstSize, initialRange, close }: { count: number; firstSize: [number, number]; initialRange: string; close: (o?: ImageExport) => void }) {
  const [format, setFormat] = useState<Format>(last.format ?? 'png');
  const [dpi, setDpi] = useState(last.dpi ?? '150');
  const [quality, setQuality] = useState(last.quality ?? 90);
  const [range, setRange] = useState(initialRange);
  const pages = parsePageRange(range, count);
  const k = safeScale(Number(dpi), firstSize[0], firstSize[1]);
  const limited = k < Number(dpi) / 72 - 0.001;
  const px = [Math.round(firstSize[0] * k), Math.round(firstSize[1] * k)];
  return (
    <Dialog
      title="Export pages as images"
      submitLabel="Export images"
      submitDisabled={!pages || !pages.length}
      onClose={() => close()}
      onSubmit={() => {
        last = { format, dpi, quality };
        if (pages) close({ format, dpi: Number(dpi), quality, pages });
      }}
    >
      <Field label="Format">
        <Segmented
          label="Image format"
          value={format}
          onChange={setFormat}
          options={[
            { value: 'png', label: 'PNG' },
            { value: 'jpg', label: 'JPG' },
          ]}
        />
      </Field>
      <Field label="Resolution">
        <Select value={dpi} onChange={setDpi} options={DPIS} />
      </Field>
      {format === 'jpg' && (
        <Field label="Quality">
          <Slider value={quality} onChange={setQuality} min={30} max={100} step={5} label="JPG quality" />
          <span className="ei-value">{quality}%</span>
        </Field>
      )}
      <RangeField value={range} onChange={setRange} count={count} />
      <p className="ei-note">
        {pages && pages.length > 1 ? `${pages.length} files, saved together in a ZIP archive. ` : ''}
        Each image is about {px[0]} × {px[1]} px{limited ? `, the largest size the page allows` : ''}.
      </p>
    </Dialog>
  );
}

const feature: Feature = {
  id: 'export-images',
  commands: [
    {
      id: 'export-images.run',
      title: 'Export pages as images',
      description: 'Save pages as PNG or JPG pictures',
      group: 'convert',
      icon: ImageIcon,
      keywords: 'png jpg jpeg picture image convert save screenshot',
      run: async () => {
        const s = state();
        if (!s.pages.length) return;
        // start from the pages selected in the organiser, if any
        const sel = s.selected.length ? toRangeText(targetPages()) : '';
        const first = s.pages[Math.min(s.current, s.pages.length - 1)];
        const dims: [number, number] = first.rot % 180 === 0 ? [first.w, first.h] : [first.h, first.w];
        const o = await openDialog<ImageExport>((close) => <ExportDialog count={s.pages.length} firstSize={dims} initialRange={sel} close={close} />);
        if (!o) return;
        const base = docBaseName();
        const files = await withBusy('Exporting images', async (progress) => {
          // the open document with everything unsaved drawn in
          const cur = await openCurrentPdf();
          try {
            return await renderToImages(cur.pdf, o, base, progress);
          } finally {
            cur.close();
          }
        });
        if (!files) return;
        const saved =
          files.length === 1
            ? await saveFile({ suggestedName: files[0].name, bytes: files[0].bytes, kind: KIND[o.format] })
            : await saveFiles(files, `${base}-images`);
        if (saved) notify(files.length === 1 ? 'Image saved' : `${files.length} images exported`);
      },
    },
  ],
};

export default feature;
