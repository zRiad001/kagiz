import { notify, openDialog } from '../app';
import { CalibrateDialog } from './CalibrateDialog';
import { pathLength, PT_PER } from './geometry';
import { setMeasureTool, useMeasure } from './store';

export { setMeasureTool };

/** Removes trailing points that sit on top of the one before (left by a double-click). */
function tidy(pts: number[]): number[] {
  const out = pts.slice();
  while (out.length >= 4 && Math.hypot(out[out.length - 2] - out[out.length - 4], out[out.length - 1] - out[out.length - 3]) < 0.5) {
    out.splice(out.length - 2, 2);
  }
  return out;
}


async function calibrate(pts: number[]) {
  const m = useMeasure.getState();
  const pageMm = pathLength(pts, false) / PT_PER.mm;
  if (pageMm < 0.5) {
    notify('The line is too short to calibrate with. Draw it over something longer.', 'error');
    return;
  }
  const unit = m.unit;
  const real = await openDialog<number>((close) => <CalibrateDialog pageMm={pageMm} unit={unit} close={close} />);
  setMeasureTool(useMeasure.getState().last);
  if (!real) return;
  const realMm = (real * PT_PER[unit]) / PT_PER.mm;
  const ratio = realMm / pageMm;
  useMeasure.getState().set({ ratio });
  notify(`Scale set: 1 mm on the page = ${+ratio.toPrecision(5)} mm`);
}

/** Ends the measurement being drawn. Returns false when it has too few points (it is then kept going). */
export function finishDraft(): boolean {
  const m = useMeasure.getState();
  const d = m.draft;
  if (!d) return false;
  const pts = tidy(d.pts);
  const need = d.kind === 'area' ? 3 : 2;
  if (pts.length / 2 < need) return false;
  m.setDraft(null);
  if (d.kind === 'calibrate') {
    void calibrate(pts.slice(0, 4));
    return true;
  }
  if (pathLength(pts, d.kind === 'area') < 0.5) return true;
  m.add({ pageKey: d.pageKey, kind: d.kind, pts });
  return true;
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}
