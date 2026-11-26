// Find and replace text: changes the words on the pages themselves (not an overlay),
// using the Edit text engine. Replace all is one undo step; "Replace one by one"
// shows each match on the page with Replace / Skip.
// Only the tiny one-by-one store loads at startup; the dialog, the text engine and the
// step bar load on first use.
import { Replace } from 'lucide-react';
import { whenActive, type Feature } from '../api';
import { useFr } from './store';

const useStepping = () => useFr((s) => !!s.step);

const feature: Feature = {
  id: 'find-replace',
  commands: [
    {
      id: 'find-replace.open',
      title: 'Find and replace text',
      description: 'Change a word or phrase everywhere it appears on the pages',
      group: 'edit',
      icon: Replace,
      shortcut: 'Ctrl+H',
      keywords: 'search substitute change word text replace all',
      run: async () => {
        // a word selected on the page is the natural thing to look for
        const sel = window.getSelection()?.toString().replace(/\s+/g, ' ').trim() ?? '';
        const initial = sel && sel.length <= 80 ? sel : undefined;
        await (await import('./open')).openFindReplace(initial);
      },
    },
  ],
  pageLayers: [{ id: 'find-replace', component: whenActive(useStepping, () => import('./Layer').then((m) => m.FindReplaceLayer)) }],
  overlays: [whenActive(useStepping, () => import('./StepBar').then((m) => m.StepBar))],
  onDocumentChange: () => useFr.getState().set({ step: null }),
};

export default feature;
