import { TextSearch } from 'lucide-react';
import { lazyComponent, type Feature } from '../api';
import { state } from '../app';

// Nothing of the search runs at startup: its store (with the search loop) and the
// panel load the first time the tab or the command is used. Before that there are no
// results, so a new document has nothing to reset.
type StoreModule = typeof import('./store');
let store: StoreModule | null = null;
const loadStore = () => import('./store').then((m) => (store = m));

/** Text the user has selected on a page (one short line), to start a search from. */
function selectedText(): string {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return '';
  const node = sel.getRangeAt(0).commonAncestorContainer;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el?.closest('.textLayer')) return '';
  const t = sel.toString().replace(/\s+/g, ' ').trim();
  return t.length <= 80 ? t : '';
}

const feature: Feature = {
  id: 'search-panel',
  sidePanels: [
    {
      id: 'search',
      title: 'Search',
      icon: TextSearch,
      order: 2,
      width: 288,
      component: lazyComponent(() => loadStore().then(() => import('./Panel')).then((m) => m.SearchPanel)),
    },
  ],
  commands: [
    {
      id: 'search.advanced',
      title: 'Search with options',
      description: 'Find words in the whole document, with options, listed by page',
      group: 'edit',
      hidden: true,
      icon: TextSearch,
      shortcut: 'Ctrl+Shift+F',
      keywords: 'find search regex regular expression whole word match case',
      run: async () => {
        const picked = selectedText();
        state().setSidebar('search');
        const s = await loadStore();
        if (picked) s.setQuery(picked, true);
        s.focusBox();
      },
    },
  ],
  onDocumentChange: () => store?.resetForNewDocument(),
};

export default feature;
