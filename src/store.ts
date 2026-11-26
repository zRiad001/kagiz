import { create } from 'zustand';
import { DEFAULT_MARK, DEFAULT_STROKE, type Annot } from './annot';
import { desktop, fileName, type DiskDoc } from './desktop';
import { dropSourcesExcept, loadSource, sourceSize, type PageRef, type Rot } from './doc';
import { extractAnnots } from './engine/annotRead';
import { buildPdf } from './engine/export';
import { loadFont } from './engine/fonts';
import { features } from './features/api';
import { PDF_KIND, pickFiles, saveFile } from './platform';
import { saveChangesDialog } from './ui/kit';
import { PasswordCancelled } from './engine/pdfjs';
import { makeSample } from './engine/sample';
import { findHits, type Hit } from './engine/search';
import { tr, type Key } from './i18n';

export type Mode = 'read' | 'pages';
export type Fit = 'width' | 'page' | null;

interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error';
}

/** One undo step: everything that Save would write. */
interface Snap {
  pages: PageRef[];
  annots: Annot[];
}

interface State {
  docName: string | null;
  /** where the document lives on disk (desktop app only) */
  filePath: string | null;
  pages: PageRef[];
  annots: Annot[];
  past: Snap[];
  future: Snap[];
  dirty: boolean;
  /**
   * Who owns the pointer on the page. 'select' is the default; annotation tools use
   * their kind ('highlight', 'ink', ...); other features use a namespaced id
   * ('redact.area') and react only to their own.
   */
  tool: string;
  markColor: string;
  strokeColor: string;
  strokeWidth: number;
  selAnnot: string | null;
  mode: Mode;
  zoom: number;
  fit: Fit;
  current: number;
  selected: string[];
  anchor: string | null;
  /** id of the open side panel ('pages' is the built-in page strip), null = closed */
  sidebar: string | null;
  rulers: boolean;
  paletteOpen: boolean;
  busy: string | null;
  toast: Toast | null;
  searchOpen: boolean;
  query: string;
  hits: Hit[];
  activeHit: number;
  searching: boolean;
  /** "go to this page" command for the viewer */
  nav: { page: number; y?: number; n: number };

  t: (k: Key) => string;
  notify: (text: string, kind?: 'info' | 'error') => void;
  openFiles: (files: File[], how: 'replace' | 'insert') => Promise<void>;
  openDocs: (docs: DiskDoc[], how: 'replace' | 'insert') => Promise<void>;
  openSample: () => Promise<void>;
  /** back to the empty state; asks first when there are unsaved changes */
  closeDocument: () => Promise<void>;
  /** shows the file dialog, then opens (replace) or inserts the chosen PDFs */
  openPicker: (how: 'replace' | 'insert') => Promise<void>;
  /** one undoable change of the page list and/or the annotations */
  editPages: (pages: PageRef[], annots?: Annot[]) => void;
  /** swaps the whole document for new bytes, as one undoable step (annotations are assumed baked in) */
  replaceDocument: (bytes: Uint8Array) => Promise<void>;
  /** inserts every page of another PDF at `at` (default: after the selection, else at the end) */
  insertDocument: (name: string, bytes: Uint8Array, at?: number) => Promise<void>;
  markDirty: () => void;
  setBusy: (text: string | null) => void;
  setMode: (m: Mode) => void;
  setZoom: (z: number, fit?: Fit) => void;
  setFit: (f: Fit) => void;
  setCurrent: (i: number) => void;
  goTo: (i: number, y?: number) => void;
  select: (keys: string[], anchor?: string | null) => void;
  clickSelect: (key: string, e: { ctrl: boolean; shift: boolean }) => void;
  rotate: (keys: string[], delta: 90 | -90) => void;
  remove: (keys: string[]) => void;
  move: (keys: string[], to: number) => void;
  undo: () => void;
  redo: () => void;
  save: (as?: boolean) => Promise<void>;
  extract: (keys: string[]) => Promise<void>;
  setSearchOpen: (open: boolean) => void;
  runSearch: (q: string) => Promise<void>;
  stepHit: (dir: 1 | -1) => void;
  toggleRail: () => void;
  setSidebar: (id: string | null) => void;
  toggleRulers: () => void;
  setPalette: (open: boolean) => void;
  setTool: (tool: string) => void;
  /** recolours the selected annotation, or sets the colour for the current tool */
  setColor: (color: string) => void;
  addAnnot: (a: Annot) => void;
  removeAnnot: (id: string) => void;
  selectAnnot: (id: string | null) => void;
}

const ZOOM_MIN = 0.1;
const ZOOM_MAX = 8;
let toastSeq = 0;
let searchSeq = 0;

const baseName = (n: string | null) => (n ?? 'document').replace(/\.pdf$/i, '');

/** Loads a PDF as a source; annotations this app wrote earlier come back as editable ones. */
async function ingest(name: string, bytes: Uint8Array): Promise<{ refs: PageRef[]; annots: Annot[] }> {
  let clean = bytes;
  let found: Awaited<ReturnType<typeof extractAnnots>>['found'] = [];
  try {
    ({ bytes: clean, found } = await extractAnnots(bytes));
  } catch (e) {
    console.error('could not read back annotations, leaving them in the page', e);
  }
  const refs = await loadSource(name, clean);
  const annots = found.flatMap((f) => (refs[f.page] ? [{ ...f.annot, pageKey: refs[f.page].key } as Annot] : []));
  return { refs, annots };
}

// Tools that rewrite the document (watermark, OCR, text edits...) leave the previous
// version in the undo history as a whole loaded file. That is what makes undo instant,
// and it is also the one thing that can grow without limit, so the history keeps at
// most this many earlier files, within this many bytes; older steps are let go.
const MAX_OLD_FILES = 8;
const MAX_OLD_BYTES = 256 * 1024 * 1024;

/** Cuts the oldest undo steps (and the farthest redo steps) that exceed the limits. */
function trimHistory(pages: PageRef[], past: Snap[], future: Snap[]): { past: Snap[]; future: Snap[] } {
  const current = new Set(pages.map((p) => p.srcId));
  const old = new Set<string>();
  let bytes = 0;
  const fits = (snap: Snap) => {
    const added = [...new Set(snap.pages.map((p) => p.srcId))].filter((id) => !current.has(id) && !old.has(id));
    const size = added.reduce((n, id) => n + sourceSize(id), 0);
    if (old.size + added.length > MAX_OLD_FILES || bytes + size > MAX_OLD_BYTES) return false;
    added.forEach((id) => old.add(id));
    bytes += size;
    return true;
  };
  // nearest steps first: the most recent undo, then the nearest redo, are the ones worth keeping
  let keepPast = 0;
  for (let i = past.length - 1; i >= 0 && fits(past[i]); i--) keepPast++;
  let keepFuture = 0;
  for (let i = 0; i < future.length && fits(future[i]); i++) keepFuture++;
  return { past: past.slice(past.length - keepPast), future: future.slice(0, keepFuture) };
}

/** Unloads every file that neither the document nor its history refers to any more. */
function releaseUnused(pages: PageRef[], past: Snap[], future: Snap[]) {
  const keep = new Set(pages.map((p) => p.srcId));
  for (const snap of past) for (const p of snap.pages) keep.add(p.srcId);
  for (const snap of future) for (const p of snap.pages) keep.add(p.srcId);
  dropSourcesExcept(keep);
}

export const useStore = create<State>((set, get) => {
  /** Replaces the page list and records the previous one in the history. */
  const commit = (pages: PageRef[], annots: Annot[] = get().annots) => {
    const s = get();
    const keys = new Set(pages.map((p) => p.key));
    const history = trimHistory(pages, [...s.past, { pages: s.pages, annots: s.annots }].slice(-100), []);
    releaseUnused(pages, history.past, history.future);
    set({
      past: history.past,
      future: [],
      pages,
      annots,
      dirty: true,
      selected: s.selected.filter((k) => keys.has(k)),
      current: Math.min(s.current, Math.max(0, pages.length - 1)),
      hits: s.hits.filter((h) => keys.has(h.pageKey)),
      activeHit: 0,
    });
  };

  const restore = ({ pages, annots }: Snap) => {
    const keys = new Set(pages.map((p) => p.key));
    const s = get();
    set({
      pages,
      annots,
      selAnnot: null,
      dirty: true,
      selected: s.selected.filter((k) => keys.has(k)),
      current: Math.min(s.current, Math.max(0, pages.length - 1)),
      hits: [],
      activeHit: 0,
    });
  };

  /**
   * Before the open document goes away: offers to save unsaved changes.
   * True = go ahead (saved, or the user chose not to save); false = stay.
   */
  const settleUnsaved = async (): Promise<boolean> => {
    const s = get();
    if (!s.dirty || !s.pages.length) return true;
    const choice = await saveChangesDialog({
      title: `Save changes to ${s.docName ?? 'this document'}?`,
      body: 'Your changes will be lost if you do not save them.',
      discard: "Don't save",
    });
    if (choice === 'cancel') return false;
    if (choice === 'discard') return true;
    await get().save();
    // still unsaved = the save dialog was cancelled or saving failed: stay
    return !get().dirty;
  };

  const load = async (items: DiskDoc[], how: 'replace' | 'insert') => {
    const s = get();
    if (how === 'replace' && !(await settleUnsaved())) return;
    set({ busy: s.t('loading') });
    try {
      const added: PageRef[] = [];
      const lifted: Annot[] = [];
      for (const it of items) {
        const got = await ingest(it.name, it.bytes);
        added.push(...got.refs);
        lifted.push(...got.annots);
      }
      if (!added.length) return;
      if (how === 'replace' || !s.pages.length) {
        searchSeq++;
        set({
          docName: items[0].name,
          filePath: (items.length === 1 && items[0].path) || null,
          pages: added,
          annots: lifted,
          selAnnot: null,
          tool: 'select',
          past: [],
          future: [],
          // several files merged, or a document that exists nowhere on disk yet (created,
          // combined, restored): closing it must ask, so it counts as unsaved from the start
          dirty: items.length > 1 || (!!desktop && !items[0].path),
          current: 0,
          selected: [],
          anchor: null,
          hits: [],
          activeHit: 0,
          query: '',
          searching: false,
          fit: 'width',
          nav: { page: 0, n: s.nav.n + 1 },
        });
        dropSourcesExcept(new Set(added.map((p) => p.srcId)));
        for (const f of features()) f.onDocumentChange?.();
      } else {
        // after the last selected page, or at the end when nothing is selected
        const cur = get();
        const lastSel = Math.max(-1, ...cur.selected.map((k) => cur.pages.findIndex((p) => p.key === k)));
        const at = lastSel >= 0 ? lastSel + 1 : cur.pages.length;
        commit([...cur.pages.slice(0, at), ...added, ...cur.pages.slice(at)], [...cur.annots, ...lifted]);
        set({ selected: added.map((p) => p.key), anchor: added[0].key });
      }
    } catch (e) {
      if (!(e instanceof PasswordCancelled)) {
        console.error(e);
        get().notify(get().t('cantOpen'), 'error');
      }
    } finally {
      set({ busy: null });
    }
  };

  return {
    docName: null,
    filePath: null,
    pages: [],
    annots: [],
    past: [],
    future: [],
    dirty: false,
    tool: 'select',
    markColor: DEFAULT_MARK,
    strokeColor: DEFAULT_STROKE,
    strokeWidth: 2,
    selAnnot: null,
    mode: 'read',
    zoom: 1,
    fit: 'width',
    current: 0,
    selected: [],
    anchor: null,
    sidebar: 'pages',
    rulers: localStorage.getItem('kagiz.rulers') === '1',
    paletteOpen: false,
    busy: null,
    toast: null,
    searchOpen: false,
    query: '',
    hits: [],
    activeHit: 0,
    searching: false,
    nav: { page: 0, n: 0 },

    t: (k) => tr(k),

    notify: (text, kind = 'info') => {
      const id = ++toastSeq;
      set({ toast: { id, text, kind } });
      setTimeout(() => get().toast?.id === id && set({ toast: null }), kind === 'error' ? 6000 : 2600);
    },

    openFiles: async (files, how) => {
      const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
      if (!pdfs.length) {
        if (files.length) get().notify(get().t('cantOpen'), 'error');
        return;
      }
      const items = await Promise.all(
        pdfs.map(async (f) => ({
          name: f.name,
          path: desktop?.pathFor(f) || undefined,
          bytes: new Uint8Array(await f.arrayBuffer()),
        })),
      );
      await load(items, how);
    },

    openDocs: (docs, how) => load(docs, how),

    openSample: async () => {
      await load([{ name: 'Kagiz-sample.pdf', bytes: await makeSample() }], 'replace');
      // the sample is only a demo: nothing to lose
      if (get().docName === 'Kagiz-sample.pdf' && !get().past.length) set({ dirty: false });
    },

    closeDocument: async () => {
      const s = get();
      if (!s.pages.length) return;
      if (!(await settleUnsaved())) return;
      searchSeq++;
      set({
        docName: null,
        filePath: null,
        pages: [],
        annots: [],
        selAnnot: null,
        tool: 'select',
        past: [],
        future: [],
        dirty: false,
        current: 0,
        selected: [],
        anchor: null,
        hits: [],
        activeHit: 0,
        query: '',
        searching: false,
        searchOpen: false,
        mode: 'read',
      });
      dropSourcesExcept(new Set());
      for (const f of features()) f.onDocumentChange?.();
    },

    openPicker: async (how) => {
      const files = await pickFiles(PDF_KIND, true);
      if (files.length) await load(files, how);
    },

    editPages: (pages, annots) => commit(pages, annots),

    replaceDocument: async (bytes) => {
      const { refs, annots } = await ingest(get().docName ?? 'document.pdf', bytes);
      commit(refs, annots);
      set({ selected: [], anchor: null, selAnnot: null });
    },

    insertDocument: async (name, bytes, at) => {
      const { refs, annots } = await ingest(name, bytes);
      const s = get();
      const lastSel = Math.max(-1, ...s.selected.map((k) => s.pages.findIndex((p) => p.key === k)));
      const where = at ?? (lastSel >= 0 ? lastSel + 1 : s.pages.length);
      commit([...s.pages.slice(0, where), ...refs, ...s.pages.slice(where)], [...s.annots, ...annots]);
      set({ selected: refs.map((p) => p.key), anchor: refs[0]?.key ?? null });
    },

    markDirty: () => !get().dirty && set({ dirty: true }),
    setBusy: (busy) => set({ busy }),

    setMode: (mode) => set((s) => ({ mode, nav: { page: s.current, n: s.nav.n + 1 } })),
    setZoom: (z, fit = null) => set({ zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)), fit }),
    setFit: (fit) => set({ fit }),
    setCurrent: (i) => get().current !== i && set({ current: i }),
    goTo: (i, y) => {
      const s = get();
      if (!s.pages.length) return;
      const page = Math.min(s.pages.length - 1, Math.max(0, i));
      set({ current: page, nav: { page, y, n: s.nav.n + 1 } });
    },

    select: (keys, anchor) => set((s) => ({ selected: keys, anchor: anchor === undefined ? s.anchor : anchor })),

    clickSelect: (key, e) => {
      const s = get();
      if (e.shift && s.anchor) {
        const a = s.pages.findIndex((p) => p.key === s.anchor);
        const b = s.pages.findIndex((p) => p.key === key);
        if (a >= 0 && b >= 0) {
          set({ selected: s.pages.slice(Math.min(a, b), Math.max(a, b) + 1).map((p) => p.key) });
          return;
        }
      }
      if (e.ctrl) {
        const has = s.selected.includes(key);
        set({ selected: has ? s.selected.filter((k) => k !== key) : [...s.selected, key], anchor: key });
        return;
      }
      set({ selected: [key], anchor: key });
    },

    rotate: (keys, delta) => {
      if (!keys.length) return;
      const set_ = new Set(keys);
      commit(
        get().pages.map((p) => (set_.has(p.key) ? { ...p, rot: ((((p.rot + delta) % 360) + 360) % 360) as Rot } : p)),
      );
    },

    remove: (keys) => {
      if (!keys.length) return;
      const set_ = new Set(keys);
      const left = get().pages.filter((p) => !set_.has(p.key));
      if (!left.length) {
        get().notify(get().t('keepOne'), 'error');
        return;
      }
      commit(left);
    },

    move: (keys, to) => {
      const s = get();
      const set_ = new Set(keys);
      const moving = s.pages.filter((p) => set_.has(p.key));
      if (!moving.length) return;
      const rest = s.pages.filter((p) => !set_.has(p.key));
      const at = s.pages.slice(0, to).filter((p) => !set_.has(p.key)).length;
      const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
      if (next.every((p, i) => p === s.pages[i])) return;
      commit(next);
    },

    undo: () => {
      const s = get();
      const prev = s.past[s.past.length - 1];
      if (!prev) return;
      set({ past: s.past.slice(0, -1), future: [{ pages: s.pages, annots: s.annots }, ...s.future] });
      restore(prev);
    },

    redo: () => {
      const s = get();
      const next = s.future[0];
      if (!next) return;
      set({ past: [...s.past, { pages: s.pages, annots: s.annots }], future: s.future.slice(1) });
      restore(next);
    },

    save: async (as = false) => {
      const s = get();
      if (!s.pages.length || s.busy) return;
      set({ busy: s.t('saving') });
      try {
        const bytes = await buildPdf(s.pages, s.annots, { final: true });
        set({ busy: null });
        // Save writes back to the file the document came from; Save as always asks.
        const written = await saveFile({
          suggestedName: `${baseName(s.docName)}.pdf`,
          bytes,
          kind: PDF_KIND,
          path: as ? undefined : s.filePath ?? undefined,
        });
        if (written) {
          set(typeof written === 'string' ? { dirty: false, filePath: written, docName: fileName(written) } : { dirty: false });
          s.notify(s.t('saved'));
        }
      } catch (e) {
        console.error(e);
        s.notify(s.t('cantSave'), 'error');
      } finally {
        set({ busy: null });
      }
    },

    extract: async (keys) => {
      const s = get();
      const set_ = new Set(keys);
      const picked = s.pages.filter((p) => set_.has(p.key));
      if (!picked.length || s.busy) return;
      set({ busy: s.t('saving') });
      try {
        const bytes = await buildPdf(picked, s.annots, { final: true });
        set({ busy: null });
        const label = picked.length === 1 ? `p${s.pages.indexOf(picked[0]) + 1}` : `${picked.length}p`;
        const suggestedName = `${baseName(s.docName)}-${label}.pdf`;
        if (await saveFile({ suggestedName, bytes, kind: PDF_KIND })) s.notify(s.t('extracted'));
      } catch (e) {
        console.error(e);
        s.notify(s.t('cantSave'), 'error');
      } finally {
        set({ busy: null });
      }
    },

    setSearchOpen: (open) => {
      if (!open) searchSeq++;
      set(open ? { searchOpen: true } : { searchOpen: false, hits: [], activeHit: 0, query: '', searching: false });
    },

    runSearch: async (q) => {
      const mine = ++searchSeq;
      set({ query: q, searching: !!q.trim(), hits: [], activeHit: 0 });
      if (!q.trim()) return;
      const hits = await findHits(get().pages, q, () => mine !== searchSeq);
      if (mine !== searchSeq) return;
      set({ hits, searching: false, activeHit: 0 });
      if (hits.length) {
        const i = get().pages.findIndex((p) => p.key === hits[0].pageKey);
        if (get().mode !== 'read') set({ mode: 'read' });
        get().goTo(i, hits[0].y);
      }
    },

    stepHit: (dir) => {
      const s = get();
      if (!s.hits.length) return;
      const activeHit = (s.activeHit + dir + s.hits.length) % s.hits.length;
      set({ activeHit });
      const h = s.hits[activeHit];
      s.goTo(
        s.pages.findIndex((p) => p.key === h.pageKey),
        h.y,
      );
    },

    toggleRail: () => set((s) => ({ sidebar: s.sidebar ? null : 'pages' })),
    setSidebar: (sidebar) => set({ sidebar }),
    toggleRulers: () => {
      const rulers = !get().rulers;
      localStorage.setItem('kagiz.rulers', rulers ? '1' : '0');
      set({ rulers });
    },
    setPalette: (paletteOpen) => set({ paletteOpen }),

    setTool: (tool) => set({ tool, selAnnot: null }),

    setColor: (color) => {
      const s = get();
      if (s.selAnnot) {
        commit(
          s.pages,
          s.annots.map((a) => (a.id === s.selAnnot ? { ...a, color } : a)),
        );
      } else if (s.tool === 'highlight') {
        set({ markColor: color });
      } else {
        set({ strokeColor: color });
      }
    },

    addAnnot: (a) => commit(get().pages, [...get().annots, a]),

    removeAnnot: (id) => {
      const s = get();
      if (!s.annots.some((a) => a.id === id)) return;
      commit(
        s.pages,
        s.annots.filter((a) => a.id !== id),
      );
      set({ selAnnot: null });
    },

    selectAnnot: (selAnnot) => set({ selAnnot }),
  };
});

// The text font is only fetched once something needs it: a text tool is picked, or the
// document has (or gets) an annotation that carries text.
const WRITES_TEXT = new Set(['text', 'callout', 'note', 'stamp']);
useStore.subscribe((s, p) => {
  if (s.tool === p.tool && s.annots === p.annots) return;
  if (WRITES_TEXT.has(s.tool) || s.tool.startsWith('sign.') || s.annots.some((a) => WRITES_TEXT.has(a.kind))) void loadFont();
});

/** In components: const t = useT(); */
export const useT = () => tr;

// Handle for scripted testing from the console or over the DevTools protocol.
(window as unknown as { kagiz: unknown }).kagiz = { store: useStore, buildPdf };
