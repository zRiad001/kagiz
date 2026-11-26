// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Crop, ScanLine } from 'lucide-react';
import type { PDFDocument } from '@cantoo/pdf-lib';
import type { Feature } from '../api';
import { Button, Checkbox, Dialog, Field, MM, notify, openDialog, parsePageRange, renderPage, state, transformDocument, withBusy, pageSize } from '../app';
import { Num, RangeField, selectedRangeText } from '../watermark/lib';
import './crop.css';

interface Margins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface Options extends Margins {
  range: string;
  discard: boolean;
}

let last: Options = { top: 10, bottom: 10, left: 10, right: 10, range: '', discard: false };

/** Visible margins in mm (as the page is seen) turned into the four sides of the page in its own coordinates. */
function userSides(m: Margins, rot: number) {
  switch (rot) {
    case 90:
      return { left: m.top, bottom: m.left, right: m.bottom, top: m.right };
    case 180:
      return { left: m.right, bottom: m.top, right: m.left, top: m.bottom };
    case 270:
      return { left: m.bottom, bottom: m.right, right: m.top, top: m.left };
    default:
      return m;
  }
}

export function applyCrop(doc: PDFDocument, o: Margins & { discard: boolean }, targets: number[]) {
  for (const i of targets) {
    const page = doc.getPage(i);
    const box = page.getCropBox();
    const rot = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
    const s = userSides(o, rot);
    const x = box.x + s.left * MM;
    const y = box.y + s.bottom * MM;
    const w = box.width - (s.left + s.right) * MM;
    const h = box.height - (s.top + s.bottom) * MM;
    page.setCropBox(x, y, w, h);
    if (o.discard) {
      page.setMediaBox(x, y, w, h);
      page.setTrimBox(x, y, w, h);
      page.setBleedBox(x, y, w, h);
      page.setArtBox(x, y, w, h);
    }
  }
}

/** Looks at the picture of a page and returns the white space around its content, in mm. null = blank page. */
async function whiteSpace(index: number): Promise<Margins | null> {
  const page = state().pages[index];
  const scale = 0.6;
  const canvas = await renderPage(page, scale);
  const { width: w, height: h } = canvas;
  const px = canvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (px[i] < 245 || px[i + 1] < 245 || px[i + 2] < 245) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const mm = (px: number) => px / scale / MM;
  return { left: mm(x0), top: mm(y0), right: mm(w - 1 - x1), bottom: mm(h - 1 - y1) };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function CropDialog({ close }: { close: (o?: Options) => void }) {
  const count = state().pages.length;
  const [o, setO] = useState(() => ({ ...last, range: selectedRangeText() }));
  const set = <K extends keyof Options>(k: K, v: Options[K]) => setO((p) => ({ ...p, [k]: v }));
  const targets = parsePageRange(o.range, count);
  const first = targets?.[0] ?? 0;

  // the smallest target page limits how much can be cut
  const room = useMemo(() => {
    const sizes = (targets ?? []).map((i) => pageSize(state().pages[i]).map((p) => p / MM));
    return { w: Math.min(...sizes.map((s) => s[0]), Infinity), h: Math.min(...sizes.map((s) => s[1]), Infinity) };
  }, [targets]);
  const fits = o.left >= 0 && o.right >= 0 && o.top >= 0 && o.bottom >= 0 && o.left + o.right < room.w - 10 && o.top + o.bottom < room.h - 10;
  const ready = !!targets?.length && fits && (o.left + o.right + o.top + o.bottom > 0);

  // picture of the first page and the crop frame drawn over it
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<[number, number]>(() => pageSize(state().pages[first]).map((p) => p / MM) as [number, number]);
  useEffect(() => {
    let dead = false;
    const page = state().pages[first];
    setSize(pageSize(page).map((p) => p / MM) as [number, number]);
    void renderPage(page, 1.4).then((shot) => {
      if (dead || !canvas.current) return;
      canvas.current.width = shot.width;
      canvas.current.height = shot.height;
      canvas.current.getContext('2d')!.drawImage(shot, 0, 0);
    });
    return () => {
      dead = true;
    };
  }, [first]);
  const pct = (v: number, of: number) => `${Math.max(0, Math.min(100, (v / of) * 100))}%`;

  const detect = async () => {
    const list = (targets ?? []).slice(0, 80);
    const found = await withBusy('Looking for white margins', async (progress) => {
      const all: Margins[] = [];
      for (const [n, i] of list.entries()) {
        progress(`Page ${n + 1} of ${list.length}`);
        const m = await whiteSpace(i);
        if (m) all.push(m);
      }
      return all;
    });
    if (!found) return;
    if (!found.length) return notify('These pages are blank, so there is nothing to crop to', 'error');
    // keep a hair of space so the edge of the content is not touched; use the page with the least white space
    const pad = 1.5;
    const least = (k: keyof Margins) => Math.max(0, round1(Math.min(...found.map((m) => m[k])) - pad));
    setO((p) => ({ ...p, top: least('top'), bottom: least('bottom'), left: least('left'), right: least('right') }));
  };

  return (
    <Dialog
      title="Crop pages"
      width={660}
      onClose={() => close()}
      onSubmit={() => {
        last = o;
        close(o);
      }}
      submitLabel="Crop pages"
      submitDisabled={!ready}
    >
      <div className="dt-split">
        <div className="dt-form">
          <p className="dt-note">How much to cut from each side, measured on the page as you see it.</p>
          <Field label="Top">
            <Num value={o.top} onChange={(v) => set('top', v)} min={0} max={500} unit="mm" label="Top" />
          </Field>
          <Field label="Bottom">
            <Num value={o.bottom} onChange={(v) => set('bottom', v)} min={0} max={500} unit="mm" label="Bottom" />
          </Field>
          <Field label="Left">
            <Num value={o.left} onChange={(v) => set('left', v)} min={0} max={500} unit="mm" label="Left" />
          </Field>
          <Field label="Right">
            <Num value={o.right} onChange={(v) => set('right', v)} min={0} max={500} unit="mm" label="Right" />
          </Field>
          <div className="dt-row">
            <Button icon={ScanLine} onClick={detect} disabled={!targets?.length}>
              Remove white margins
            </Button>
          </div>
          {!fits && <p className="dt-note" style={{ color: 'var(--danger)' }}>That cuts too much. Leave at least 10 mm of the smallest page.</p>}
          <RangeField label="Pages" value={o.range} onChange={(v) => set('range', v)} count={count} />
          <Checkbox checked={o.discard} onChange={(v) => set('discard', v)} label="Discard the cropped area" hint="The page becomes smaller for good. Otherwise the cut parts are only hidden." />
        </div>
        <aside className="cr-stage" aria-label="Crop preview">
          <div className="cr-sheet">
            <canvas ref={canvas} width={220} height={310} />
            <div className="cr-clip">
              <div
                className="cr-keep"
                style={{
                  left: pct(o.left, size[0]),
                  top: pct(o.top, size[1]),
                  right: pct(o.right, size[0]),
                  bottom: pct(o.bottom, size[1]),
                }}
              />
            </div>
          </div>
          <span className="dt-cap">
            Page {first + 1}: {Math.max(0, Math.round(size[0] - o.left - o.right))} × {Math.max(0, Math.round(size[1] - o.top - o.bottom))} mm kept
          </span>
        </aside>
      </div>
    </Dialog>
  );
}

const feature: Feature = {
  id: 'crop',
  commands: [
    {
      id: 'pages.crop',
      title: 'Crop pages',
      description: 'Cut the margins off the pages, or let Kagiz find the white margins for you',
      group: 'pages',
      icon: Crop,
      keywords: 'trim margins white space cropbox',
      run: async () => {
        const o = await openDialog<Options>((close) => <CropDialog close={close} />);
        if (!o) return;
        const targets = parsePageRange(o.range, state().pages.length) ?? [];
        const ok = await transformDocument('Cropping pages', (doc) => applyCrop(doc, o, targets));
        if (ok) notify(`Cropped ${targets.length} ${targets.length === 1 ? 'page' : 'pages'}`);
      },
    },
  ],
};

export default feature;
