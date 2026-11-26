import { useState } from 'react';
import { PDFArray, PDFDict, PDFName, PDFNumber, type PDFDocument } from '@cantoo/pdf-lib';
import { Dialog, Field, Segmented, Select, MM, notify, openDialog, parsePageRange, state, transformDocument } from '../app';
import { Num, PagePreview, RangeField, Split, selectedRangeText } from '../watermark/lib';

type Paper = 'A3' | 'A4' | 'A5' | 'Letter' | 'Legal' | 'custom';

const PAPER: Record<Exclude<Paper, 'custom'>, [number, number]> = {
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
};

interface Options {
  paper: Paper;
  width: number;
  height: number;
  orientation: 'same' | 'portrait' | 'landscape';
  fit: 'fit' | 'keep';
  range: string;
}

let last: Options = { paper: 'A4', width: 210, height: 297, orientation: 'same', fit: 'fit', range: '' };

const N = (s: string) => PDFName.of(s);

/** Matrix taking a point of the page (origin at its lower-left corner, size uw x uh) to the page as displayed. */
function toDisplay(rot: number, uw: number, uh: number): number[] {
  if (rot === 90) return [0, -1, 1, 0, 0, uw];
  if (rot === 180) return [-1, 0, 0, -1, uw, uh];
  if (rot === 270) return [0, 1, -1, 0, uh, 0];
  return [1, 0, 0, 1, 0, 0];
}

/**
 * Moves the content of each page onto a sheet of another size. The page is edited in place
 * (content wrapped in a scale and move), so links, comments, text and bookmarks all stay.
 * Used by the real action and by the preview.
 */
export function applyResize(doc: PDFDocument, o: Options, targets: number[]) {
  const ctx = doc.context;
  const base = o.paper === 'custom' ? [o.width, o.height] : PAPER[o.paper];
  for (const i of targets) {
    const page = doc.getPage(i);
    const box = page.getCropBox();
    const rot = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
    const sideways = rot % 180 !== 0;
    const vw = sideways ? box.height : box.width;
    const vh = sideways ? box.width : box.height;

    // target sheet as displayed
    let W = Math.min(base[0], base[1]) * MM;
    let H = Math.max(base[0], base[1]) * MM;
    const landscape = o.orientation === 'same' ? vw > vh : o.orientation === 'landscape';
    if (landscape) [W, H] = [H, W];
    const k = o.fit === 'fit' ? Math.min(W / vw, H / vh) : 1;
    const tx = (W - k * vw) / 2;
    const ty = (H - k * vh) / 2;

    // old display matrix, new display matrix, and the page-space map between them (a scale and a move)
    const uw = sideways ? H : W;
    const uh = sideways ? W : H;
    const old = toDisplay(rot, box.width, box.height);
    const nw = toDisplay(rot, uw, uh);
    const px = k * old[4] + tx - nw[4];
    const py = k * old[5] + ty - nw[5];
    // transpose of the linear part turns a displayed offset back into page space
    const e = old[0] * px + old[1] * py - k * box.x;
    const f = old[2] * px + old[3] * py - k * box.y;

    const map = (x: number, y: number): [number, number] => [k * x + e, k * y + f];
    const node = page.node;
    node.normalize();
    node.wrapContentStreams(ctx.register(ctx.stream(`q ${k} 0 0 ${k} ${e} ${f} cm\n`)), ctx.register(ctx.stream('Q\n')));

    // annotations keep their place on the moved content
    for (const ref of node.Annots()?.asArray() ?? []) {
      const a = ctx.lookup(ref);
      if (!(a instanceof PDFDict)) continue;
      const nums = (arr: unknown) => (arr instanceof PDFArray ? arr.asArray().map((v) => (ctx.lookup(v) as PDFNumber).asNumber()) : null);
      const rect = nums(a.lookup(N('Rect')));
      if (rect?.length === 4) {
        const [x0, y0] = map(rect[0], rect[1]);
        const [x1, y1] = map(rect[2], rect[3]);
        a.set(N('Rect'), ctx.obj([Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]));
      }
      for (const key of ['QuadPoints', 'Vertices', 'L']) {
        const pts = nums(a.lookup(N(key)));
        if (pts) a.set(N(key), ctx.obj(pts.flatMap((_, j) => (j % 2 ? [] : map(pts[j], pts[j + 1])))));
      }
      const ink = a.lookup(N('InkList'));
      if (ink instanceof PDFArray)
        a.set(
          N('InkList'),
          ctx.obj(
            ink.asArray().map((s) => {
              const pts = nums(ctx.lookup(s)) ?? [];
              return pts.flatMap((_, j) => (j % 2 ? [] : map(pts[j], pts[j + 1])));
            }),
          ),
        );
    }

    page.setMediaBox(0, 0, uw, uh);
    page.setCropBox(0, 0, uw, uh);
    for (const key of ['TrimBox', 'BleedBox', 'ArtBox']) node.delete(N(key));
  }
}

function ResizeDialog({ close }: { close: (o?: Options) => void }) {
  const count = state().pages.length;
  const [o, setO] = useState(() => ({ ...last, range: selectedRangeText() }));
  const set = <K extends keyof Options>(k: K, v: Options[K]) => setO((p) => ({ ...p, [k]: v }));
  const targets = parsePageRange(o.range, count);
  const ready = !!targets?.length && (o.paper !== 'custom' || (o.width >= 20 && o.height >= 20 && o.width <= 5000 && o.height <= 5000));

  return (
    <Dialog
      title="Change page size"
      width={680}
      onClose={() => close()}
      onSubmit={() => {
        last = o;
        close(o);
      }}
      submitLabel="Change page size"
      submitDisabled={!ready}
    >
      <Split preview={<PagePreview index={targets?.[0] ?? 0} deps={[JSON.stringify(o)]} build={(doc) => (ready ? applyResize(doc, o, [0]) : undefined)} />}>
        <Field label="New size">
          <Select
            value={o.paper}
            onChange={(v) => set('paper', v)}
            options={[
              { value: 'A3', label: 'A3 (297 × 420 mm)' },
              { value: 'A4', label: 'A4 (210 × 297 mm)' },
              { value: 'A5', label: 'A5 (148 × 210 mm)' },
              { value: 'Letter', label: 'Letter (216 × 279 mm)' },
              { value: 'Legal', label: 'Legal (216 × 356 mm)' },
              { value: 'custom', label: 'Custom size' },
            ]}
          />
        </Field>
        {o.paper === 'custom' && (
          <Field label="Width and height">
            <Num value={o.width} onChange={(v) => set('width', v)} min={20} max={5000} unit="mm" label="Width" />
            <span aria-hidden>×</span>
            <Num value={o.height} onChange={(v) => set('height', v)} min={20} max={5000} unit="mm" label="Height" />
          </Field>
        )}
        <Field label="Orientation">
          <Segmented
            label="Orientation"
            value={o.orientation}
            onChange={(v) => set('orientation', v)}
            options={[
              { value: 'same', label: 'Same as each page' },
              { value: 'portrait', label: 'Portrait' },
              { value: 'landscape', label: 'Landscape' },
            ]}
          />
        </Field>
        <Field label="Content">
          <Segmented
            label="Content"
            value={o.fit}
            onChange={(v) => set('fit', v)}
            options={[
              { value: 'fit', label: 'Scale to fit' },
              { value: 'keep', label: 'Keep size, centre' },
            ]}
          />
        </Field>
        <RangeField value={o.range} onChange={(v) => set('range', v)} count={count} />
        {o.fit === 'keep' && <p className="dt-note">With a smaller sheet, content that does not fit is cut off at the edge.</p>}
      </Split>
    </Dialog>
  );
}

export async function resizePages() {
  const o = await openDialog<Options>((close) => <ResizeDialog close={close} />);
  if (!o) return;
  const targets = parsePageRange(o.range, state().pages.length) ?? [];
  const ok = await transformDocument('Changing page size', (doc) => applyResize(doc, o, targets));
  if (ok) notify(`Page size changed on ${targets.length} ${targets.length === 1 ? 'page' : 'pages'}`);
}
