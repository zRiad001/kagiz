// State and the search run of the Search panel. It lives outside the component so the
// results survive switching to another side panel and back.
import { create } from 'zustand';
import { state, useStore } from '../app';
import { clearTextCache, makeMatcher, searchPage, type Found, type Hit, type Options } from './engine';

/** Stop listing after this many matches; the panel says so. */
export const MAX_RESULTS = 3000;

export interface SearchState {
  query: string;
  options: Options;
  phase: 'idle' | 'running' | 'done';
  /** pages looked at / pages to look at */
  done: number;
  total: number;
  error: string | null;
  found: Found[];
  /** the array that was handed to the viewer: the panel owns the highlights while the viewer holds this very array */
  hits: Hit[];
  truncated: boolean;
  /** the user stopped the run before the last page */
  stopped: boolean;
  /** the document has pages but none of them has any text */
  noText: boolean;
  /** the row the user (or the keyboard) is on while the viewer does not show our hits */
  active: number;
  /** bumped to move the keyboard focus into the box */
  focusTick: number;
}

const initial: SearchState = {
  query: '',
  options: { matchCase: false, wholeWords: false, regex: false },
  phase: 'idle',
  done: 0,
  total: 0,
  error: null,
  found: [],
  hits: [],
  truncated: false,
  stopped: false,
  noText: false,
  active: 0,
  focusTick: 0,
};

export const useSearch = create<SearchState>(() => ({ ...initial }));
const set = useSearch.setState;
const get = useSearch.getState;

let run = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
/** the user picked a row while the run was still going: do not jump away at the end */
let picked = false;
let pending = false;

export const cancelSearch = () => {
  run++;
  pending = false;
  clearTimeout(timer);
};

/** Stops a running search and keeps what it found so far. */
export function stopSearch() {
  if (get().phase !== 'running') return;
  cancelSearch();
  set({ phase: 'done', stopped: true });
}

/** Puts our results on the pages (the viewer reads hits, activeHit and query from the store). */
function publish(hits: Hit[], active: number, query: string) {
  useStore.setState({ hits, activeHit: active, query, searching: false });
}

export const owns = () => get().hits.length > 0 && useStore.getState().hits === get().hits;

/** Index of the highlighted match: the viewer's when it shows our hits, else the panel's own. */
export function activeIndex(): number {
  return owns() ? useStore.getState().activeHit : get().active;
}

export function goToHit(i: number, scroll = true) {
  const { found, hits } = get();
  if (!found[i]) return;
  picked = true;
  set({ active: i });
  useStore.setState({ hits, activeHit: i, query: get().query });
  if (scroll) {
    const s = state();
    const at = s.pages.findIndex((p) => p.key === found[i].hit.pageKey);
    if (at >= 0) {
      if (s.mode !== 'read') s.setMode('read');
      s.goTo(at, found[i].hit.y);
    }
  }
}

export function stepHit(dir: 1 | -1) {
  const n = get().found.length;
  if (!n) return;
  goToHit((activeIndex() + dir + n) % n);
}

/** Clears the results, and the highlights when they are ours. */
export function clearSearch() {
  const mine = owns();
  cancelSearch();
  picked = false;
  set({ ...initial, options: get().options, focusTick: get().focusTick });
  if (mine) publish([], 0, '');
}

export function setQuery(query: string, immediately = false) {
  set({ query });
  schedule(immediately);
}

export function setOption(name: keyof Options, value: boolean) {
  set({ options: { ...get().options, [name]: value } });
  schedule(true);
}

export const focusBox = () => set({ focusTick: get().focusTick + 1 });

function schedule(immediately: boolean) {
  clearTimeout(timer);
  const { query, options } = get();
  if (!query.trim()) {
    clearSearch();
    return;
  }
  // an invalid pattern is reported at once, without waiting for the pause in typing
  const m = makeMatcher(query, options);
  if (!m.ok) {
    const mine = owns();
    cancelSearch();
    set({ error: m.error, phase: 'idle', found: [], hits: [], truncated: false, stopped: false, noText: false });
    if (mine) publish([], 0, '');
    return;
  }
  set({ error: null });
  if (immediately) void startSearch();
  else {
    pending = true;
    timer = setTimeout(() => void startSearch(), 280);
  }
}

/** The text or an option changed and the search has not started yet (the pause after typing). */
export const isPending = () => pending;

/** Runs the search now. Safe to call again: the earlier run stops. */
export async function startSearch(quiet = false) {
  clearTimeout(timer);
  pending = false;
  const { query, options } = get();
  const matcher = makeMatcher(query, options);
  if (!query.trim() || !matcher.ok) return;
  const mine = ++run;
  const pages = state().pages.slice();
  const wasOwner = owns();
  picked = false;
  set({ phase: 'running', done: 0, total: pages.length, error: null, found: [], truncated: false, stopped: false, noText: false, active: 0 });
  if (wasOwner) publish([], 0, query);

  const found: Found[] = [];
  let textPages = 0;
  let lastFlush = 0;
  let hitsOut: Hit[] = [];
  const flush = () => {
    hitsOut = found.map((f) => f.hit);
    const active = picked ? get().active : 0;
    set({ found: found.slice(), hits: hitsOut, active });
    publish(hitsOut, Math.min(active, Math.max(0, hitsOut.length - 1)), query);
    lastFlush = Date.now();
  };

  for (let i = 0; i < pages.length; i++) {
    if (mine !== run) return;
    try {
      const r = await searchPage(pages[i], i, matcher);
      if (mine !== run) return;
      if (!r.empty) textPages++;
      for (const f of r.found) {
        if (found.length >= MAX_RESULTS) break;
        found.push(f);
      }
    } catch (e) {
      console.error('search: page could not be read', e);
    }
    set({ done: i + 1 });
    if (found.length >= MAX_RESULTS) {
      set({ truncated: true });
      break;
    }
    if (found.length && Date.now() - lastFlush > 200) flush();
  }
  if (mine !== run) return;
  flush();
  set({ phase: 'done', done: pages.length, noText: pages.length > 0 && textPages === 0 });
  if (found.length && !picked && !quiet) {
    // start from the first match on or after the page in view
    const cur = state().current;
    const first = Math.max(0, found.findIndex((f) => f.page >= cur));
    goToHit(first);
    picked = false;
  }
}

/** The panel stops searching but keeps its results (the user may come back to them). */
export function resetForNewDocument() {
  const mine = owns();
  cancelSearch();
  picked = false;
  clearTextCache();
  set({ ...initial, options: get().options, focusTick: get().focusTick });
  if (mine) publish([], 0, '');
}

/** Pages added, removed or replaced: the results no longer match, so search again. */
let signature = '';
useStore.subscribe((s) => {
  const sig = s.pages.map((p) => p.key).join('|');
  if (sig === signature) return;
  signature = sig;
  const cur = get();
  if (cur.phase === 'idle' && !cur.found.length) return;
  if (!s.pages.length) {
    resetForNewDocument();
    return;
  }
  if (cur.query.trim()) {
    clearTimeout(timer);
    timer = setTimeout(() => void startSearch(true), 350);
  }
});
