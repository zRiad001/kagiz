// The command behind "Find and replace text", loaded on first use.
import { openDialog, state } from '../app';
import { FindReplaceDialog, type FrChoice } from './Dialog';
import { replaceAll, startSteps, useFr } from './run';

/** `initial`: the text selected on the page when the command started (read before this module loaded). */
export async function openFindReplace(initial: string | undefined) {
  const st = useFr.getState();
  if (st.step) st.set({ step: null });
  const c = await openDialog<FrChoice>((close) => <FindReplaceDialog close={close} initial={initial} />);
  if (!c) return;
  if (state().mode !== 'read') state().setMode('read');
  if (c.how === 'all') await replaceAll(c.o, c.replacement, c.pages, c.unreadable);
  else await startSteps(c.index, c.o, c.replacement, c.pages);
}
