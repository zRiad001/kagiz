import { Bookmark, BookmarkPlus } from 'lucide-react';
import { lazyComponent, type Feature } from '../api';
import { state } from '../app';
import { needsWrite, resetForNewDocument, useOutline, watchPages } from './store';

// At startup only the tree store loads (it reads the file's bookmarks at an idle
// moment). The panel loads when its tab is first opened; the writer on Save.
watchPages();

const feature: Feature = {
  id: 'outline',
  sidePanels: [
    {
      id: 'outline',
      title: 'Bookmarks',
      icon: Bookmark,
      order: 1,
      width: 272,
      component: lazyComponent(() => import('./Panel').then((m) => m.OutlinePanel)),
    },
  ],
  commands: [
    {
      id: 'outline.add',
      title: 'Add bookmark',
      description: 'Bookmark the place you are reading, for the table of contents',
      group: 'edit',
      icon: BookmarkPlus,
      shortcut: 'Ctrl+B',
      keywords: 'outline table of contents toc',
      run: async () => (await import('./Panel')).addBookmark(),
    },
    {
      id: 'outline.show',
      title: 'Show bookmarks',
      group: 'view',
      icon: Bookmark,
      hidden: true,
      keywords: 'outline table of contents toc',
      run: () => state().setSidebar('outline'),
    },
  ],
  saveFilter: {
    active: needsWrite,
    apply: async (doc) => {
      // Only a Save of the whole document maps page for page; an extract of a few
      // pages keeps whatever the file had.
      if (doc.getPageCount() !== state().pages.length) return;
      (await import('./write')).writeOutline(doc, useOutline.getState().nodes);
    },
  },
  onDocumentChange: resetForNewDocument,
};

export default feature;
