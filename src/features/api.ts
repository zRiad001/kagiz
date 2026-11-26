// The extension surface of the app. Every capability beyond the core viewer is a
// "feature": a folder under src/features/ whose index file default-exports a Feature.
// Features are discovered automatically; nothing else has to be edited to add one.
import { createElement, lazy, Suspense, useSyncExternalStore, type ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { PDFDocument } from '@cantoo/pdf-lib';
import type { PDFPageProxy } from 'pdfjs-dist';
import { create } from 'zustand';
import type { PageRef, Source } from '../doc';

export type Viewport = ReturnType<PDFPageProxy['getViewport']>;

export type Group = 'file' | 'edit' | 'pages' | 'sign' | 'protect' | 'convert' | 'review' | 'view';

/** Order and wording of the groups in the Tools view and the command palette. */
export const GROUPS: { id: Group; title: string }[] = [
  { id: 'edit', title: 'Edit' },
  { id: 'pages', title: 'Organise pages' },
  { id: 'sign', title: 'Fill and sign' },
  { id: 'review', title: 'Review' },
  { id: 'protect', title: 'Protect' },
  { id: 'convert', title: 'Convert and export' },
  { id: 'file', title: 'File' },
  { id: 'view', title: 'View' },
];

export interface Command {
  /** unique, dotted: 'watermark.add' */
  id: string;
  /** what the user reads; sentence case, starts with a verb: 'Add watermark' */
  title: string;
  /** one plain line for the Tools view: what it does, not how */
  description?: string;
  group: Group;
  icon?: LucideIcon;
  /** extra words the palette should match */
  keywords?: string;
  /** e.g. 'Ctrl+Shift+P', 'F11', 'Ctrl+=' (modifiers in this order: Ctrl, Shift, Alt) */
  shortcut?: string;
  /** default true: the command is disabled while no document is open */
  needsDoc?: boolean;
  /** extra condition; called on every render of a menu, keep it cheap */
  enabled?: () => boolean;
  /** why the command is greyed out right now, in a few plain words ("This document has no form fields") */
  disabledReason?: () => string | null;
  /** for on/off commands: whether it is on right now (shown as a tick in menus) */
  checked?: () => boolean;
  /** true = reachable from the palette and shortcut only, not listed in the Tools view */
  hidden?: boolean;
  run: () => void | Promise<void>;
}

export interface SidePanel {
  id: string;
  title: string;
  icon: LucideIcon;
  /** lower comes first; the built-in page strip is 0 */
  order?: number;
  /** hide the tab while it has nothing to show (default: always visible) */
  visible?: () => boolean;
  /** px, default 264 */
  width?: number;
  component: ComponentType;
}

export interface PageLayerProps {
  page: PageRef;
  /** position of the page in the document (0-based) */
  index: number;
  proxy: PDFPageProxy;
  /** viewport at scale 1 with the page's full rotation: use it to convert coordinates */
  unit: Viewport;
  /** CSS pixels per point */
  scale: number;
}

/** A component drawn on top of every visible page, sized to the page. */
export interface PageLayer {
  id: string;
  component: ComponentType<PageLayerProps>;
}

export interface Feature {
  id: string;
  commands?: Command[];
  sidePanels?: SidePanel[];
  pageLayers?: PageLayer[];
  /** mounted once at the app root: mode bars, floating toolbars, global listeners */
  overlays?: ComponentType[];
  /**
   * Rewrites one source file before it is merged into the output (example: bake
   * form values). Return null when this source needs no change.
   */
  sourceFilter?: (src: Source) => Promise<Uint8Array | null>;
  /** Last touch on the output right before a real Save (example: encryption). */
  saveFilter?: { active: () => boolean; apply: (doc: PDFDocument) => void | Promise<void> };
  /** Shown on the empty start sheet, under the Open buttons (example: recent files). */
  emptyState?: ComponentType;
  /** A different document was opened: drop per-document state. */
  onDocumentChange?: () => void;
}

interface Registry {
  features: Feature[];
  add: (f: Feature) => void;
}

export const useFeatures = create<Registry>((set) => ({
  features: [],
  add: (f) => set((s) => (s.features.some((x) => x.id === f.id) ? s : { features: [...s.features, f] })),
}));

export const features = () => useFeatures.getState().features;
export const allCommands = (): Command[] => features().flatMap((f) => f.commands ?? []);

let started = false;
/** Loads every feature folder. A feature that fails to load is reported and skipped. */
export function loadFeatures() {
  if (started) return;
  started = true;
  // One chunk with every feature's metadata (see _registry/all.ts). Index files are
  // metadata only, so this is small; dialogs, engines and libraries load on use.
  import('./_registry/all')
    .then(({ featureModules }) => {
      const add = useFeatures.getState().add;
      for (const [path, m] of Object.entries(featureModules)) {
        if (m.default?.id) add(m.default);
        else console.error(`feature ${path} has no default export with an id`);
      }
    })
    .catch((e) => console.error('features failed to load', e));
}

/* ------------------------------------------------------------------------------------
   Paying only for what is used. A feature's index file holds metadata (ids, titles,
   icons, cheap `enabled` checks) and nothing heavy: dialogs, engines and libraries come
   from a dynamic `import()` inside `run`, and components through the helpers below.
   ------------------------------------------------------------------------------------ */

type Loader<P> = () => Promise<ComponentType<P>>;

/** A component whose code is fetched the first time it renders (React.lazy + Suspense, no fallback). */
export function lazyComponent<P extends object = object>(load: Loader<P>): ComponentType<P> {
  const Lazy = lazy(async () => ({ default: await load() }));
  return function LazyComponent(props: P) {
    return createElement(Suspense, { fallback: null }, createElement(Lazy as ComponentType<P>, props));
  };
}

/**
 * A page layer or overlay that only matters in a mode: renders nothing, loads nothing,
 * until `useActive` (a hook reading a small store) says the mode is on. From then on the
 * real component stays mounted, so it behaves exactly as an always-mounted one would
 * (it hides itself and cleans up when the mode ends).
 */
export function whenActive<P extends object = object>(useActive: (props: P) => boolean, load: Loader<P>): ComponentType<P> {
  const Real = lazyComponent(load);
  let on = false;
  return function Gate(props: P) {
    const active = useActive(props);
    if (active) on = true;
    return on ? createElement(Real, props) : null;
  };
}

/** Runs `task` when the renderer is idle (falls back to a short timeout). Returns a cancel function. */
export function whenIdle(task: () => void, timeout = 2000): () => void {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(task, { timeout });
    return () => w.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(task, 200);
  return () => window.clearTimeout(id);
}

/*
 * Feature state ticks. A command's `enabled` / `checked` / `disabledReason` and a side
 * panel's `visible` often read state a feature keeps to itself. Instead of the shell
 * polling them, a feature calls `notifyFeatureState()` when that state changes (or
 * registers its store once with `watchFeatureStore`), and the shell re-renders on
 * `useFeatureTick()`. Notifications are coalesced to one per microtask.
 */
let featureTick = 0;
let tickQueued = false;
const tickListeners = new Set<() => void>();
export function notifyFeatureState() {
  if (tickQueued) return;
  tickQueued = true;
  queueMicrotask(() => {
    tickQueued = false;
    featureTick++;
    for (const l of tickListeners) l();
  });
}
const subscribeTick = (l: () => void) => {
  tickListeners.add(l);
  return () => void tickListeners.delete(l);
};
/** Re-renders the calling component whenever some feature's private state changed. */
export function useFeatureTick(): number {
  return useSyncExternalStore(subscribeTick, () => featureTick);
}
/** Calls notifyFeatureState on every change of a (zustand) store. Returns the unsubscribe function. */
export function watchFeatureStore(store: { subscribe: (listener: () => void) => () => void }): () => void {
  return store.subscribe(notifyFeatureState);
}

/** 'Ctrl+Shift+S' for a keyboard event, in the same spelling Command.shortcut uses. */
export function comboOf(e: KeyboardEvent): string {
  let key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  // On a keyboard layout whose letters are not A-Z (Cyrillic, Greek...) the physical key
  // decides, as in every editor: Ctrl+Z is the key where Z sits, whatever it types.
  if (e.key.length === 1 && e.key.charCodeAt(0) > 127) {
    const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(e.code);
    if (m) key = m[1] ?? m[2];
  }
  return `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.altKey ? 'Alt+' : ''}${key}`;
}
