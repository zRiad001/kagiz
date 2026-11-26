import { AppWindow, FolderSearch, History, LogOut } from 'lucide-react';
import { lazyComponent, type Feature } from '../api';
import { state } from '../app';
import { exitApp, hasDesktop, newWindow, showInFolder } from '../../platform';
import { useStore } from '../../store';
import { useRecent } from './recentStore';

// The list on the start sheet and the Open recent dialog load when they are shown;
// remembering opened files needs only the small store.
const showRecent = async () => (await import('./Dialog')).showRecent();

// Remember every document that has a place on disk (opened, or saved under a new name).
function remember() {
  const s = state();
  if (hasDesktop && s.pages.length > 0 && s.filePath && s.docName) useRecent.getState().add(s.filePath, s.docName);
}
useStore.subscribe((s, prev) => {
  if (s.filePath !== prev.filePath || (s.docName !== prev.docName && s.filePath) || (s.pages.length > 0 && prev.pages.length === 0)) remember();
});
remember();

const RecentStartLazy = lazyComponent(() =>
  import('./RecentList').then(({ RecentStart }) => function RecentOnStart() {
    return <RecentStart onShowAll={() => void showRecent()} />;
  }),
);

const feature: Feature = {
  id: 'recent',
  emptyState: RecentStartLazy,
  commands: [
    {
      id: 'recent.open',
      title: 'Open recent',
      description: 'Pick one of the last 12 files you opened',
      group: 'file',
      icon: History,
      needsDoc: false,
      enabled: () => hasDesktop,
      disabledReason: () => (hasDesktop ? null : 'Only available in the desktop app'),
      run: showRecent,
    },
    {
      id: 'recent.showInFolder',
      title: 'Open file location',
      description: 'Show this file in Explorer',
      group: 'file',
      icon: FolderSearch,
      keywords: 'reveal explorer folder directory',
      enabled: () => hasDesktop && !!state().filePath,
      disabledReason: () => (!hasDesktop ? 'Only available in the desktop app' : state().filePath ? null : 'This document is not saved as a file yet'),
      run: () => {
        const p = state().filePath;
        if (p) showInFolder(p);
      },
    },
    {
      id: 'recent.newWindow',
      title: 'New window',
      description: 'Open an empty Kagiz window',
      group: 'file',
      icon: AppWindow,
      shortcut: 'Ctrl+Shift+N',
      needsDoc: false,
      run: () => newWindow(),
    },
    {
      id: 'recent.exit',
      title: 'Exit',
      description: 'Close all windows and quit Kagiz',
      group: 'file',
      icon: LogOut,
      needsDoc: false,
      enabled: () => hasDesktop,
      disabledReason: () => (hasDesktop ? null : 'Only available in the desktop app'),
      run: () => exitApp(),
    },
  ],
};

export default feature;
