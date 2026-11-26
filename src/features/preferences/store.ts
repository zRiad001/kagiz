// Preferences: one zustand store, one localStorage key (`kagiz.prefs`, JSON).
//
// Other features can read a setting with the typed getters at the bottom (`prefs()`,
// `autosaveEnabled()`...). The appearance (System / Light / Dark) is not kept here: it is
// owned by the desktop shell (see electron/main.cjs, preferences.json in the user-data
// folder) so it is applied before the first window opens. The store only mirrors it.
import { create } from 'zustand';
import { canSetAppearance, canSetGraphics, getAppearance, getGraphics, setAppearance, setGraphics, type Appearance, type Graphics } from '../../platform';
import type { Layout } from '../view-modes/store';

export const PREFS_KEY = 'kagiz.prefs';
/**
 * The autosave switch is also mirrored under its own key so the autosave feature can read it
 * without importing this folder: '1' = keep a recovery copy while working (default), '0' = do not.
 */
export const AUTOSAVE_KEY = 'kagiz.pref.autosave';

export type ZoomStart = 'width' | 'page' | 'actual' | 'last';
export type LayoutStart = Layout | 'last';
export type PanelStart = 'pages' | 'bookmarks' | 'closed' | 'keep';

/** The view the user left a document in: used by "Keep the last one I used". */
export interface LastView {
  /** 'width' / 'page' while a fit mode was on, null when a fixed zoom was set */
  fit: 'width' | 'page' | null;
  /** zoom factor (1 = 100%), used when `fit` is null */
  zoom: number;
}

export interface Prefs {
  zoom: ZoomStart;
  layout: LayoutStart;
  panel: PanelStart;
  rulers: boolean;
  autosave: boolean;
  lastView: LastView;
}

export const DEFAULT_PREFS: Prefs = {
  zoom: 'width',
  layout: 'last',
  panel: 'keep',
  rulers: false,
  autosave: true,
  lastView: { fit: 'width', zoom: 1 },
};

const ZOOMS: ZoomStart[] = ['width', 'page', 'actual', 'last'];
const LAYOUT_IDS = ['single', 'two', 'cover', 'page', 'last'];
const PANELS: PanelStart[] = ['pages', 'bookmarks', 'closed', 'keep'];

function sanitize(raw: unknown): Prefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const lv = (r.lastView && typeof r.lastView === 'object' ? r.lastView : {}) as Record<string, unknown>;
  const zoom = typeof lv.zoom === 'number' && lv.zoom >= 0.1 && lv.zoom <= 8 ? lv.zoom : 1;
  return {
    zoom: ZOOMS.includes(r.zoom as ZoomStart) ? (r.zoom as ZoomStart) : DEFAULT_PREFS.zoom,
    layout: LAYOUT_IDS.includes(r.layout as string) ? (r.layout as LayoutStart) : DEFAULT_PREFS.layout,
    panel: PANELS.includes(r.panel as PanelStart) ? (r.panel as PanelStart) : DEFAULT_PREFS.panel,
    rulers: typeof r.rulers === 'boolean' ? r.rulers : DEFAULT_PREFS.rulers,
    autosave: typeof r.autosave === 'boolean' ? r.autosave : DEFAULT_PREFS.autosave,
    lastView: { fit: lv.fit === 'width' || lv.fit === 'page' ? lv.fit : lv.fit === null ? null : 'width', zoom },
  };
}

function readStored(): Prefs {
  try {
    const text = localStorage.getItem(PREFS_KEY);
    return sanitize(text ? JSON.parse(text) : null);
  } catch {
    return { ...DEFAULT_PREFS, lastView: { ...DEFAULT_PREFS.lastView } };
  }
}

function writeStored(p: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    localStorage.setItem(AUTOSAVE_KEY, p.autosave ? '1' : '0');
  } catch {
    /* storage may be unavailable: the choice then lasts until the window closes */
  }
}

interface PrefsState extends Prefs {
  /** mirror of the shell's choice; 'system' until the shell has answered (and always in a browser tab) */
  appearance: Appearance;
  /** the saved graphics choice, and what the running app uses until it is restarted */
  graphics: Graphics;
  graphicsRunning: Graphics;
  setGraphics: (g: Graphics) => Promise<void>;
  /** changes some settings; saved at once and visible to every other tab */
  set: (patch: Partial<Prefs>) => void;
  setAppearance: (a: Appearance) => Promise<void>;
  /** every setting back to its default, appearance included */
  reset: () => Promise<void>;
}

export const usePrefs = create<PrefsState>((set) => ({
  ...readStored(),
  appearance: 'system',
  graphics: 'smooth',
  graphicsRunning: 'smooth',
  setGraphics: async (graphics) => {
    set({ graphics });
    await setGraphics(graphics);
  },
  set: (patch) => {
    // Merge into what is stored now, not into this tab's copy: another tab may have
    // changed a different setting in the meantime.
    const next = sanitize({ ...readStored(), ...patch });
    writeStored(next);
    set(next);
  },
  setAppearance: async (appearance) => {
    set({ appearance });
    await setAppearance(appearance);
  },
  reset: async () => {
    const next = sanitize(DEFAULT_PREFS);
    writeStored(next);
    set({ ...next, appearance: 'system' });
    await setAppearance('system');
    set({ graphics: 'smooth' });
    await setGraphics('smooth');
  },
}));

// Other tabs and windows share localStorage: follow their changes.
window.addEventListener('storage', (e) => {
  if (e.key === PREFS_KEY) usePrefs.setState(readStored());
});

// The shell owns the appearance; ask it once what it is.
if (canSetAppearance) void getAppearance().then((appearance) => usePrefs.setState({ appearance }));
if (canSetGraphics) void getGraphics().then((g) => usePrefs.setState({ graphics: g.saved, graphicsRunning: g.running }));

// Make sure the autosave mirror key exists even before the first change.
try {
  if (localStorage.getItem(AUTOSAVE_KEY) === null) localStorage.setItem(AUTOSAVE_KEY, usePrefs.getState().autosave ? '1' : '0');
} catch {
  /* ignore */
}

/* ---------- typed getters for other features ---------- */

/** All open-document settings as they are right now. */
export const prefs = (): Prefs => {
  const { zoom, layout, panel, rulers, autosave, lastView } = usePrefs.getState();
  return { zoom, layout, panel, rulers, autosave, lastView };
};
export const startZoom = (): ZoomStart => usePrefs.getState().zoom;
export const startLayout = (): LayoutStart => usePrefs.getState().layout;
export const startPanel = (): PanelStart => usePrefs.getState().panel;
export const showRulersOnStart = (): boolean => usePrefs.getState().rulers;
/** Whether recovery copies should be written while a document has unsaved changes. */
export const autosaveEnabled = (): boolean => usePrefs.getState().autosave;
