// Tabs (desktop shell): each tab is its own copy of the app. This feature tells the tab
// strip what this tab shows, closes the document when the shell asks, and makes "Open"
// put files into tabs of their own instead of replacing the document in this one.
import { SquarePlus } from 'lucide-react';
import type { Feature } from '../api';
import { useStore, type Fit } from '../../store';
import {
  PDF_KIND,
  inTabs,
  newTab,
  onTabCloseDocument,
  onTabSnapshot,
  openPathsInTabs,
  pickFiles,
  reportTabState,
  tabRestored,
  takeTabRestore,
  type TabRestore,
  type TabSnapshot,
} from '../../platform';
import { desktop, fileName } from '../../desktop';

/** Opens files in tabs and says what went wrong for those that could not be opened. */
async function openInTabs(paths: string[]): Promise<boolean> {
  const results = await openPathsInTabs(paths);
  let any = false;
  results.forEach((r, i) => {
    if (r.ok) {
      any = true;
      if (r.focused && r.here && paths.length === 1) useStore.getState().notify(`${fileName(paths[i])} is already open`);
    } else {
      useStore.getState().notify(`Could not open ${fileName(paths[i])}. ${r.message}`, 'error');
    }
  });
  return any;
}

if (inTabs) {
  const report = (closed = false) => {
    const s = useStore.getState();
    reportTabState({ name: s.docName, path: s.filePath, dirty: s.dirty, hasDoc: s.pages.length > 0, busy: !!s.busy, closed });
  };
  useStore.subscribe((s, p) => {
    if (s.docName !== p.docName || s.filePath !== p.filePath || s.dirty !== p.dirty || s.pages.length > 0 !== p.pages.length > 0 || !!s.busy !== !!p.busy) report();
  });
  report();

  // Ctrl+W / the tab's close button on the last tab: the shell already asked about unsaved changes.
  onTabCloseDocument(() => {
    useStore.setState({ dirty: false });
    void useStore.getState().closeDocument();
  });

  // Sleeping tabs (electron/main.cjs): before a hidden tab is put to sleep the shell asks
  // whether anything would be lost and where the tab is; after waking, the file is opened
  // again and this puts it back on the same page, zoom, fit and side panel.
  onTabSnapshot((): TabSnapshot => {
    const s = useStore.getState();
    const no = (reason: string): TabSnapshot => ({ ok: false, reason, current: s.current });
    if (s.pages.length === 0) return no('no document');
    if (s.dirty) return no('unsaved changes');
    if (!s.filePath) return no('no file on disk');
    if (s.busy) return no('busy');
    if (s.past.length || s.future.length) return no('undo history');
    if (s.mode !== 'read') return no('mode');
    if (s.tool !== 'select') return no('tool');
    if (s.searchOpen || s.paletteOpen) return no('search or palette open');
    if (document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')) return no('dialog open');
    return { ok: true, reason: '', current: s.current, zoom: s.zoom, fit: s.fit, sidebar: s.sidebar };
  });

  void takeTabRestore().then((r) => {
    if (!r) return;
    const apply = (snap: TabRestore) => {
      const s = useStore.getState();
      if (typeof snap.zoom === 'number') s.setZoom(snap.zoom, (snap.fit ?? null) as Fit);
      else if (snap.fit !== undefined) s.setFit((snap.fit ?? null) as Fit);
      if (snap.sidebar !== undefined) s.setSidebar(snap.sidebar);
      // Two frames: the viewer has laid out its pages at the restored zoom before it scrolls.
      // (A frame that does not come, e.g. a page not drawn yet, is replaced by a short timeout.)
      const frame = (cb: () => void) => {
        let done = false;
        const go = () => {
          if (done) return;
          done = true;
          cb();
        };
        requestAnimationFrame(go);
        setTimeout(go, 120);
      };
      frame(() =>
        frame(() => {
          useStore.getState().goTo(snap.current);
          frame(() => frame(() => tabRestored()));
        }),
      );
    };
    const ready = () => {
      const s = useStore.getState();
      return s.pages.length > 0 && !s.busy;
    };
    if (ready()) apply(r);
    else {
      const stop = useStore.subscribe(() => {
        if (!ready()) return;
        stop();
        apply(r);
      });
    }
  });

  // Open and drop put each file in a tab of its own (an empty tab is reused, an open file is
  // focused). Inserting pages into this document still works as before.
  const { openPicker, openFiles, closeDocument } = useStore.getState();
  useStore.setState({
    // "Close document" with other tabs open closes the tab too; only an explicit close does
    // that (a page reload also ends up without a document, and must not close the tab).
    closeDocument: async () => {
      const had = useStore.getState().pages.length > 0;
      await closeDocument();
      if (had && useStore.getState().pages.length === 0) report(true);
    },
    openPicker: async (how) => {
      if (how !== 'replace') return openPicker(how);
      const files = await pickFiles(PDF_KIND, true);
      if (!files.length) return;
      if (files.some((f) => !f.path)) return useStore.getState().openDocs(files, 'replace');
      await openInTabs(files.map((f) => f.path!));
    },
    openFiles: async (files, how) => {
      const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      const paths = pdfs.map((f) => desktop?.pathFor(f) || '');
      if (how !== 'replace' || !pdfs.length || paths.some((p) => !p)) return openFiles(files, how);
      await openInTabs(paths);
    },
  });
}

const feature: Feature = {
  id: 'tabs',
  commands: inTabs
    ? [
        {
          id: 'tabs.new',
          title: 'New tab',
          description: 'Open an empty tab in this window',
          group: 'file',
          icon: SquarePlus,
          shortcut: 'Ctrl+T',
          keywords: 'tab blank start',
          needsDoc: false,
          run: () => newTab(),
        },
      ]
    : [],
};

export default feature;
