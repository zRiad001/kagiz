import { notify, openDialog, parsePageRange, state, withBusy } from '../app';
import { PrintDialog } from './PrintDialog';
import { pageIndexes, printPages, printToPdfForTestRun } from './run';
import type { PrintOptions } from './sheet';

export async function printDocument() {
  const o = await openDialog<PrintOptions>((close) => <PrintDialog close={close} />);
  if (!o) return;
  const s = state();
  const idx = pageIndexes(o, s.pages.length, s.current, parsePageRange);
  if (!idx) return;
  const sent = await withBusy('Preparing to print', (progress) => printPages(idx, o, progress));
  if (sent) notify(idx.length === 1 ? 'Page sent to the printer' : `${idx.length} pages sent to the printer`);
}

/** Test hook: print the same sheets to a PDF (desktop test runs only) instead of showing the dialog. */
export function printTest(o: PrintOptions) {
  const s = state();
  const idx = pageIndexes(o, s.pages.length, s.current, parsePageRange);
  return idx ? printToPdfForTestRun(idx, o) : null;
}
