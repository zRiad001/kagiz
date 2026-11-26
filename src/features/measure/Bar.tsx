import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Copy, Pentagon, Ruler, Spline, Trash2, MoveDiagonal } from 'lucide-react';
import { Button, IconButton, notify, state, transformDocument, useStore } from '../app';
import { ModeHint } from '../redact/ModeHint';
import { copyText, finishDraft, setMeasureTool } from './tools';
import { KIND_LABEL, UNITS, valueLine, type Kind, type Unit } from './geometry';
import { isMeasureTool, kindOfTool, liveItems, useMeasure, type Measurement } from './store';
import { embedLabelFont, writeMeasurements } from './write';
import '../redact/modebar.css';
import './measure.css';

export { liveItems };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export async function keepOnPage() {
  const m = useMeasure.getState();
  const all = liveItems();
  const chosen = m.sel ? all.filter((x) => x.id === m.sel) : all;
  if (!chosen.length) {
    notify('There is nothing to keep yet. Measure something first.', 'error');
    return;
  }
  const { unit, ratio } = m;
  const before = state().pages.map((p) => p.key);
  const ok = await transformDocument('Adding measurements', async (doc) => {
    const font = await embedLabelFont(doc);
    const byPage = new Map<number, Measurement[]>();
    for (const x of chosen) byPage.set(x.page, [...(byPage.get(x.page) ?? []), x]);
    for (const [i, list] of byPage) writeMeasurements(doc, doc.getPage(i), list, font, unit, ratio);
  });
  if (!ok) return;
  // The document was rebuilt, so its pages have new keys: carry the remaining
  // measurements over to the same page positions.
  const after = state().pages.map((p) => p.key);
  const kept = new Set(chosen.map((x) => x.id));
  const map = new Map(before.map((k, i) => [k, after[i]]));
  useMeasure.getState().set({
    items: useMeasure
      .getState()
      .items.filter((x) => !kept.has(x.id) && map.get(x.pageKey))
      .map((x) => ({ ...x, pageKey: map.get(x.pageKey)! })),
  });
  useMeasure.getState().select(null);
  notify(`Kept ${plural(chosen.length, 'measurement', 'measurements')} on the page`);
}

function List() {
  const sel = useMeasure((s) => s.sel);
  const unit = useMeasure((s) => s.unit);
  const ratio = useMeasure((s) => s.ratio);
  useMeasure((s) => s.items);
  useStore((s) => s.pages);
  const items = liveItems();
  const st = useMeasure.getState();
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (id: string, text: string) => {
    void copyText(text).then(() => setCopied(id));
  };

  return (
    <div className="mode-pop" role="dialog" aria-label="Measurements">
      {items.length ? (
        <div className="mode-pop-list">
          {items.map((m) => {
            const value = valueLine(m.kind, m.pts, unit, ratio);
            return (
              <div key={m.id} className={`mode-row${sel === m.id ? ' is-sel' : ''}`}>
                <button
                  type="button"
                  className="mode-row-main"
                  onClick={() => {
                    st.select(m.id);
                    state().goTo(m.page);
                  }}
                >
                  <span className="mode-row-kind">
                    {KIND_LABEL[m.kind]} · p. {m.page + 1}
                  </span>
                  <span className="mode-row-text mode-row-value">{value}</span>
                </button>
                <IconButton icon={Copy} label={copied === m.id ? 'Copied' : 'Copy value'} small onClick={() => copy(m.id, value)} />
                <IconButton icon={Trash2} label="Delete measurement" small onClick={() => st.remove(m.id)} />
              </div>
            );
          })}
        </div>
      ) : (
        <p className="mode-pop-empty">No measurements yet. Pick Distance, Perimeter or Area and click on the page.</p>
      )}
      <div className="mode-pop-foot">
        <span className="grow">{copied === 'all' ? 'Copied all values' : ''}</span>
        <Button
          variant="quiet"
          icon={Copy}
          disabled={!items.length}
          onClick={() =>
            copy(
              'all',
              items.map((m) => `${KIND_LABEL[m.kind]}\tpage ${m.page + 1}\t${valueLine(m.kind, m.pts, unit, ratio)}`).join('\n'),
            )
          }
        >
          Copy all
        </Button>
      </div>
    </div>
  );
}

const HINT: Record<Kind | 'calibrate', string> = {
  distance: 'Click two points. Shift snaps the angle.',
  perimeter: 'Click each point, double-click to finish.',
  area: 'Click each corner, double-click to close.',
  calibrate: 'Draw over something of known length.',
};

const ratioText = (r: number) => String(+r.toPrecision(6));

function ScalePop({ close }: { close: () => void }) {
  return (
    <div className="mode-pop is-left ms-scale-pop" role="dialog" aria-label="Scale">
      <div className="mode-pop-body">
        <div className="mode-pop-title">Scale</div>
        <label className="mode-pop-row">
          <span>1 mm on the page =</span>
          <ScaleInput />
          <span>mm in reality</span>
        </label>
        <p className="mode-pop-note">For a plan drawn at 1:100, type 100. Or calibrate: draw a line over something whose real length you know.</p>
        <div className="mode-pop-row">
          <Button
            onClick={() => {
              close();
              setMeasureTool('calibrate');
            }}
          >
            Calibrate…
          </Button>
          <Button variant="quiet" onClick={() => useMeasure.getState().set({ ratio: 1 })}>
            Reset to 1:1
          </Button>
        </div>
      </div>
    </div>
  );
}

function ScaleInput() {
  const ratio = useMeasure((s) => s.ratio);
  const [text, setText] = useState(ratioText(ratio));
  const box = useRef<HTMLInputElement>(null);
  // follow outside changes (calibration, reset), but never fight the user's typing
  useEffect(() => {
    if (document.activeElement !== box.current) setText(ratioText(ratio));
  }, [ratio]);
  const v = Number(text.replace(',', '.'));
  const valid = Number.isFinite(v) && v > 0;
  return (
    <input
      ref={box}
      className="input mode-num"
      inputMode="decimal"
      aria-label="Real millimetres for one millimetre on the page"
      aria-invalid={!valid}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value.replace(',', '.'));
        if (Number.isFinite(n) && n > 0) useMeasure.getState().set({ ratio: n });
      }}
      onBlur={() => setText(ratioText(useMeasure.getState().ratio))}
    />
  );
}

export function MeasureBar() {
  const tool = useStore((s) => s.tool);
  const mode = useStore((s) => s.mode);
  const hasDoc = useStore((s) => s.pages.length > 0);
  useStore((s) => s.pages);
  const open = useMeasure((s) => s.listOpen);
  const unit = useMeasure((s) => s.unit);
  const sel = useMeasure((s) => s.sel);
  const draft = useMeasure((s) => s.draft);
  useMeasure((s) => s.items);
  const ratio = useMeasure((s) => s.ratio);
  const anchor = useRef<HTMLSpanElement>(null);
  const scaleAnchor = useRef<HTMLSpanElement>(null);
  const [scaleOpen, setScaleOpen] = useState(false);
  const active = isMeasureTool(tool);

  useEffect(() => {
    if (!scaleOpen) return;
    const away = (e: PointerEvent) => {
      if (!scaleAnchor.current?.contains(e.target as Node)) setScaleOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setScaleOpen(false);
      }
    };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [scaleOpen]);

  useEffect(() => {
    if (active && (mode !== 'read' || !hasDoc)) state().setTool('select');
  }, [active, mode, hasDoc]);

  useEffect(() => {
    if (!active) {
      const st = useMeasure.getState();
      st.setDraft(null);
      st.select(null);
      st.set({ listOpen: false });
    }
  }, [active]);

  // Keys: Esc cancels a measurement in progress (a second Esc leaves the mode),
  // Enter finishes it, Backspace takes back the last point, Delete removes the selected one.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return;
      const st = useMeasure.getState();
      if (e.key === 'Escape' && (st.draft || st.listOpen)) {
        e.preventDefault();
        if (st.listOpen) st.set({ listOpen: false });
        else st.setDraft(null);
      } else if (e.key === 'Enter' && st.draft) {
        e.preventDefault();
        finishDraft();
      } else if (e.key === 'Backspace' && st.draft) {
        e.preventDefault();
        const pts = st.draft.pts.slice(0, -2);
        st.setDraft(pts.length ? { ...st.draft, pts } : null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && st.sel) {
        e.preventDefault();
        st.remove(st.sel);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!anchor.current?.contains(e.target as Node)) useMeasure.getState().set({ listOpen: false });
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);

  if (!active || mode !== 'read' || !hasDoc) return null;

  const kind = kindOfTool(tool);
  const items = liveItems();
  const st = useMeasure.getState();
  const hint = draft
    ? kind === 'distance' || kind === 'calibrate'
      ? 'Click the second point. Esc cancels.'
      : 'Double-click to finish. Esc cancels.'
    : sel
      ? 'Press Delete to remove it.'
      : HINT[kind];

  return (
    <div className="mode-bar ms-bar" role="toolbar" aria-label="Measure">
      <span className="mode-title" title={hint}>
        <Ruler size={17} aria-hidden />
        Measure
      </span>
      <span className="sep" aria-hidden />
      <Button variant="quiet" className="mode-tool" icon={MoveDiagonal} aria-pressed={kind === 'distance'} onClick={() => setMeasureTool('distance')}>
        Distance
      </Button>
      <Button variant="quiet" className="mode-tool" icon={Spline} aria-pressed={kind === 'perimeter'} onClick={() => setMeasureTool('perimeter')}>
        Perimeter
      </Button>
      <Button variant="quiet" className="mode-tool" icon={Pentagon} aria-pressed={kind === 'area'} onClick={() => setMeasureTool('area')}>
        Area
      </Button>
      <span className="sep" aria-hidden />
      <select className="input" aria-label="Units" title="Units" value={unit} onChange={(e) => st.set({ unit: e.target.value as Unit })}>
        {UNITS.map((u) => (
          <option key={u} value={u}>
            {u}
          </option>
        ))}
      </select>
      <span className="mode-anchor" ref={scaleAnchor}>
        <Button
          variant="quiet"
          className="mode-count mode-tool"
          aria-haspopup="dialog"
          aria-expanded={scaleOpen}
          aria-pressed={kind === 'calibrate'}
          onClick={() => setScaleOpen(!scaleOpen)}
          title="Scale and calibration"
        >
          Scale 1:{ratioText(ratio)}
          <ChevronDown size={15} aria-hidden />
        </Button>
        {scaleOpen && <ScalePop close={() => setScaleOpen(false)} />}
      </span>
      <ModeHint text={hint} />
      <span className="mode-anchor" ref={anchor}>
        <Button variant="quiet" className="mode-count" aria-haspopup="dialog" aria-expanded={open} onClick={() => st.set({ listOpen: !open })} title="Show the list of measurements">
          <span className="count-n">{items.length ? plural(items.length, 'measurement', 'measurements') : 'No measurements'}</span>
          <ChevronDown size={15} aria-hidden />
        </Button>
        {open && <List />}
      </span>
      <Button
        disabled={!items.length}
        onClick={() => void keepOnPage()}
        title={sel ? 'Write the selected measurement into the document as an annotation' : 'Write all measurements into the document as annotations'}
      >
        {sel ? 'Keep selected' : 'Keep on page'}
      </Button>
      <Button variant="quiet" disabled={!items.length} onClick={() => st.clear()}>
        Clear
      </Button>
      <span className="sep" aria-hidden />
      <Button variant="quiet" onClick={() => state().setTool('select')} title="Done (Esc)">
        Done
      </Button>
    </div>
  );
}
