import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Checkbox, Dialog, Field, Select, Segmented, parsePageRange, openCurrentPdf, renderPage, renderProxy, state } from '../app';
import { RangeField, selectedRangeText } from '../watermark/lib';
import { pageIndexes } from './run';
import { PAPERS, Sheet, planSheets, type PaperId, type PrintOptions, type SheetImage } from './sheet';
import './print.css';

const letterRegions = /^(en-us|en-ca|es-mx|en-ph)/i;

/** The last choices of this session. */
let remembered: PrintOptions = {
  pages: 'all',
  range: '',
  perSheet: 1,
  scale: 'fit',
  orientation: 'auto',
  paper: letterRegions.test(navigator.language) ? 'letter' : 'a4',
  annotations: true,
};

/** Preview size in CSS px of the long side of a sheet. */
const PREVIEW_BOX = 190;

export function PrintDialog({ close }: { close: (o?: PrintOptions) => void }) {
  const [o, setO] = useState<PrintOptions>(() => {
    const sel = selectedRangeText();
    return sel ? { ...remembered, pages: 'range', range: sel } : remembered;
  });
  const set = <K extends keyof PrintOptions>(k: K, v: PrintOptions[K]) => setO((x) => ({ ...x, [k]: v }));
  const count = state().pages.length;
  const current = state().current;
  const idx = useMemo(() => pageIndexes(o, count, current, parsePageRange), [o.pages, o.range, count, current]);
  const rangeBad = o.pages === 'range' && !idx;
  const sheets = idx ? Math.ceil(idx.length / o.perSheet) : 0;
  const actualOk = o.perSheet === 1;

  const submit = () => {
    if (!idx) return;
    remembered = { ...o, scale: actualOk ? o.scale : 'fit' };
    close(remembered);
  };

  return (
    <Dialog title="Print" onClose={() => close()} onSubmit={submit} submitLabel="Print" submitDisabled={!idx} width={660}>
      <div className="print-dialog">
        <div className="print-controls">
          <div className="group" style={{ borderTop: 0, paddingTop: 0 }}>
            <div className="group-title">Pages</div>
            <Segmented
              label="Pages to print"
              value={o.pages}
              onChange={(v) => set('pages', v)}
              options={[
                { value: 'all', label: 'All' },
                { value: 'current', label: `Current (${current + 1})` },
                { value: 'range', label: 'Range' },
              ]}
            />
            {o.pages === 'range' && (
              <RangeField value={o.range} onChange={(v) => set('range', v)} count={count} />
            )}
            <span className="print-count">
              {idx ? `${idx.length} ${idx.length === 1 ? 'page' : 'pages'} on ${sheets} ${sheets === 1 ? 'sheet' : 'sheets'}` : `Enter pages between 1 and ${count}`}
            </span>
          </div>

          <div className="group">
            <div className="group-title">Layout</div>
            <Field label="Pages per sheet">
              <Select<string>
                value={String(o.perSheet)}
                onChange={(v) => set('perSheet', Number(v) as 1 | 2 | 4)}
                options={[
                  { value: '1', label: '1 (one page on each sheet)' },
                  { value: '2', label: '2 pages' },
                  { value: '4', label: '4 pages' },
                ]}
              />
            </Field>
            <Row label="Scale">
              <Segmented
                label="Scale"
                value={actualOk ? o.scale : 'fit'}
                onChange={(v) => actualOk && set('scale', v)}
                options={[
                  { value: 'fit', label: 'Fit to paper' },
                  { value: 'actual', label: 'Actual size' },
                ]}
              />
            </Row>
            {!actualOk && <span className="print-note">Actual size is only available with one page per sheet.</span>}
            {actualOk && o.scale === 'actual' && <span className="print-note">Pages larger than the paper are cut off at the edges.</span>}
            <Row label="Orientation">
              <Segmented
                label="Orientation"
                value={o.orientation}
                onChange={(v) => set('orientation', v)}
                options={[
                  { value: 'auto', label: 'Automatic' },
                  { value: 'portrait', label: 'Portrait' },
                  { value: 'landscape', label: 'Landscape' },
                ]}
              />
            </Row>
            <Field label="Paper">
              <Select<PaperId> value={o.paper} onChange={(v) => set('paper', v)} options={(Object.keys(PAPERS) as PaperId[]).map((k) => ({ value: k, label: PAPERS[k].label }))} />
            </Field>
          </div>

          <div className="group">
            <Checkbox checked={o.annotations} onChange={(v) => set('annotations', v)} label="Print annotations" hint="Highlights, notes and drawings you added" />
            <p className="print-note">You choose the printer and the number of copies in the next window.</p>
          </div>
        </div>
        <Preview o={o} idx={idx} />
      </div>
    </Dialog>
  );
}

/** A labelled row for controls that are not a single input (a label element would forward clicks to the first button). */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <span className="field-control">{children}</span>
    </div>
  );
}

/** The first sheet as it will come out of the printer. */
function Preview({ o, idx }: { o: PrintOptions; idx: number[] | null }) {
  const [images, setImages] = useState<SheetImage[]>([]);
  const cur = useRef<Promise<Awaited<ReturnType<typeof openCurrentPdf>>> | null>(null);

  useEffect(() => {
    return () => {
      void cur.current?.then((c) => c.close());
    };
  }, []);

  const firstIdx = useMemo(() => (idx ? idx.slice(0, o.perSheet) : []), [idx, o.perSheet]);
  const key = firstIdx.join(',') + '|' + o.annotations;

  useEffect(() => {
    let dead = false;
    if (!firstIdx.length) {
      setImages([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const out: SheetImage[] = [];
        for (const i of firstIdx) {
          let canvas: HTMLCanvasElement;
          let scale: number;
          if (o.annotations) {
            cur.current ??= openCurrentPdf();
            const proxy = await (await cur.current).pdf.getPage(i + 1);
            const v = proxy.getViewport({ scale: 1 });
            scale = 420 / Math.max(v.width, v.height);
            canvas = await renderProxy(proxy, scale);
          } else {
            scale = 0.9;
            canvas = await renderPage(state().pages[i], scale);
          }
          out.push({ url: canvas.toDataURL('image/jpeg', 0.8), wPt: canvas.width / scale, hPt: canvas.height / scale });
        }
        if (!dead) setImages(out);
      } catch (e) {
        console.error('print preview failed', e);
      }
    }, 120);
    return () => {
      dead = true;
      clearTimeout(t);
    };
  }, [key]);

  // A blank sheet of the right shape until the first page has been drawn.
  const plan = useMemo(() => {
    const pages = images.length ? images : [{ url: '', wPt: 595, hPt: 842 }];
    return planSheets(pages, o)[0];
  }, [images, o.perSheet, o.orientation, o.paper]);
  const mm = `${(PREVIEW_BOX / Math.max(PAPERS[o.paper].w, PAPERS[o.paper].h)).toFixed(4)}px`;
  return (
    <aside className="print-preview" aria-label="Preview of the first sheet">
      <Sheet plan={plan} perSheet={o.perSheet} scale={o.scale} mm={mm} />
      <span className="print-preview-label">{idx ? `Sheet 1 of ${Math.ceil(idx.length / o.perSheet)}` : 'No pages chosen'}</span>
    </aside>
  );
}
