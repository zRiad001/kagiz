// Turns the chosen pages into print sheets in a hidden container and hands them to the system print dialog.
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { printPage, printToPdfForTest } from '../../platform';
import { openCurrentPdf, renderPage, renderProxy, state } from '../app';
import { PAPERS, Sheet, planSheets, type PrintOptions, type SheetImage } from './sheet';

const DPI = 200;
/** Never rasterise beyond this many pixels on the long side (huge drawings). */
const MAX_SIDE = 5000;

export function pageIndexes(o: Pick<PrintOptions, 'pages' | 'range'>, count: number, current: number, parse: (t: string, n: number) => number[] | null): number[] | null {
  if (o.pages === 'all') return Array.from({ length: count }, (_, i) => i);
  if (o.pages === 'current') return [Math.min(Math.max(current, 0), count - 1)];
  const r = parse(o.range, count);
  return r && r.length ? r : null;
}

async function toImage(canvas: HTMLCanvasElement, pxPerPt: number): Promise<SheetImage> {
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not encode page'))), 'image/jpeg', 0.92));
  return { url: URL.createObjectURL(blob), wPt: canvas.width / pxPerPt, hPt: canvas.height / pxPerPt };
}

/** Rasterises the given page indexes. With annotations on, the document is read as Save would write it. */
export async function rasterise(indexes: number[], annotations: boolean, dpi: number, progress?: (t: string) => void): Promise<SheetImage[]> {
  const out: SheetImage[] = [];
  const cur = annotations ? await openCurrentPdf() : null;
  try {
    for (const [n, i] of indexes.entries()) {
      progress?.(`Preparing page ${n + 1} of ${indexes.length}`);
      let canvas: HTMLCanvasElement;
      let scale = dpi / 72;
      if (cur) {
        const proxy = await cur.pdf.getPage(i + 1);
        const v = proxy.getViewport({ scale: 1 });
        scale = Math.min(scale, MAX_SIDE / Math.max(v.width, v.height));
        canvas = await renderProxy(proxy, scale);
      } else {
        const page = state().pages[i];
        scale = Math.min(scale, 6);
        canvas = await renderPage(page, scale);
      }
      out.push(await toImage(canvas, scale));
      canvas.width = canvas.height = 1;
    }
  } finally {
    cur?.close();
  }
  return out;
}

/** Builds the print container. Returns a cleanup function. */
async function mountSheets(images: SheetImage[], o: PrintOptions) {
  const plans = planSheets(images, o);
  const container = document.createElement('div');
  container.id = 'kagiz-print';
  const style = document.createElement('style');
  style.id = 'kagiz-print-page';
  const p = PAPERS[o.paper];
  // Named pages let a sheet that must be landscape sit between portrait ones.
  style.textContent = `@page { margin: 0; }
@page kz-port { size: ${p.w}mm ${p.h}mm; margin: 0; }
@page kz-land { size: ${p.h}mm ${p.w}mm; margin: 0; }`;
  document.head.append(style);
  document.body.append(container);
  const root = createRoot(container);
  flushSync(() =>
    root.render(
      <>
        {plans.map((plan, i) => (
          <Sheet key={i} plan={plan} perSheet={o.perSheet} scale={o.scale} mm="1mm" print />
        ))}
      </>,
    ),
  );
  await Promise.all(Array.from(container.querySelectorAll('img')).map((im) => im.decode().catch(() => undefined)));
  return {
    sheets: plans.length,
    first: plans[0],
    cleanup: () => {
      root.unmount();
      container.remove();
      style.remove();
      images.forEach((im) => URL.revokeObjectURL(im.url));
    },
  };
}

/** Rasterises, shows the system print dialog and cleans up. Resolves true when it was sent to a printer. */
export async function printPages(indexes: number[], o: PrintOptions, progress: (t: string) => void): Promise<boolean> {
  const images = await rasterise(indexes, o.annotations, DPI, progress);
  progress('Opening the print dialog');
  const m = await mountSheets(images, o);
  try {
    const p = PAPERS[o.paper];
    return await printPage({
      landscape: m.first.landscape,
      pageSize: { width: p.w * 1000, height: p.h * 1000 },
    });
  } finally {
    m.cleanup();
  }
}

/** Test hook: the same sheets, but returned as the PDF the print dialog would receive. */
export async function printToPdfForTestRun(indexes: number[], o: PrintOptions): Promise<Uint8Array | null> {
  const images = await rasterise(indexes, o.annotations, DPI);
  const m = await mountSheets(images, o);
  try {
    return await printToPdfForTest();
  } finally {
    m.cleanup();
  }
}
