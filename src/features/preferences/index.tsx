import { Keyboard, Settings } from 'lucide-react';
import type { Feature } from '../api';
import { openDialog, state, useStore } from '../app';
import { useOutline } from '../outline/store';
import { useView } from '../view-modes/store';
import { prefs, showRulersOnStart, usePrefs } from './store';
import './global.css';

// The two dialogs (and their styles) load when they are opened; what runs at startup
// is only the small part that applies the preferences to a document.

/* ---------- rulers: the start state is the preference ---------- */

if (state().rulers !== showRulersOnStart()) useStore.setState({ rulers: showRulersOnStart() });

/* ---------- remembering the last zoom ---------- */

// Fit mode or fixed zoom the user last chose, for "Keep the last one I used".
// Changes made by opening a document (the nav counter moves) or by us are not the user's.
let applying = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
useStore.subscribe((s, prev) => {
  if (applying || !s.pages.length || s.nav.n !== prev.nav.n) return;
  const fitChanged = s.fit !== prev.fit;
  if (!fitChanged && !(s.fit === null && s.zoom !== prev.zoom)) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const now = state();
    usePrefs.getState().set({ lastView: { fit: now.fit, zoom: now.zoom } });
  }, 300);
});

/* ---------- applying the open-document settings ---------- */

let token = 0;

function applyOpenDefaults() {
  const s = state();
  if (!s.pages.length) return; // the document was closed, nothing to set up
  const p = prefs();
  const mine = ++token;
  applying = true;
  try {
    if (p.zoom === 'width') s.setFit('width');
    else if (p.zoom === 'page') s.setFit('page');
    else if (p.zoom === 'actual') s.setZoom(1, null);
    else if (p.lastView.fit) s.setFit(p.lastView.fit);
    else s.setZoom(p.lastView.zoom, null);

    // View-modes saves the layout the user picks; setting the state directly leaves that
    // remembered choice alone, so "Keep the last one I used" still means the last real choice.
    if (p.layout !== 'last') useView.setState({ layout: p.layout });

    if (p.panel === 'pages') s.setSidebar('pages');
    else if (p.panel === 'closed') s.setSidebar(null);
    else if (p.panel === 'bookmarks') {
      // Pages until the bookmarks have been read; then Bookmarks if the document has any.
      s.setSidebar('pages');
      let unsub = () => {};
      let giveUp: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        unsub();
        clearTimeout(giveUp);
      };
      const check = () => {
        if (mine !== token) return stop();
        const o = useOutline.getState();
        if (o.loading) return;
        if (o.nodes.length) {
          if (state().sidebar === 'pages') state().setSidebar('outline');
          stop();
        }
      };
      giveUp = setTimeout(stop, 5000);
      // Start looking only after every feature has had its onDocumentChange: the bookmark
      // panel resets and re-reads its tree there, and until then it still shows the old one.
      setTimeout(() => {
        if (mine !== token) return stop();
        unsub = useOutline.subscribe(check);
        check();
      }, 0);
    }
  } finally {
    applying = false;
  }
}

/* ---------- commands ---------- */

const feature: Feature = {
  id: 'preferences',
  commands: [
    {
      id: 'preferences.open',
      title: 'Preferences',
      description: 'Appearance, what a document looks like when it opens, and saving',
      group: 'file',
      icon: Settings,
      shortcut: 'Ctrl+,',
      keywords: 'settings options appearance theme dark light zoom layout rulers autosave recovery defaults',
      needsDoc: false,
      run: async () => {
        const { PreferencesDialog } = await import('./PreferencesDialog');
        await openDialog<void>((close) => <PreferencesDialog close={() => close()} />);
      },
    },
    {
      id: 'preferences.shortcuts',
      title: 'Keyboard shortcuts',
      description: 'Every key that does something, in one list',
      group: 'file',
      icon: Keyboard,
      shortcut: 'Ctrl+/',
      keywords: 'keys hotkeys keybindings help reference',
      needsDoc: false,
      run: async () => {
        const { ShortcutsDialog } = await import('./ShortcutsDialog');
        await openDialog<void>((close) => <ShortcutsDialog close={() => close()} />);
      },
    },
  ],
  onDocumentChange: applyOpenDefaults,
};

export default feature;
