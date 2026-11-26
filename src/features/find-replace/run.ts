// Reading the document once for the dialog, Replace all, and the one-by-one mode.
import { currentPdfBytes, notify, pageProxy, PDFDocument, state, transformDocument } from '../app';
import { loadFaces } from '../edit-content/faces';
import { makeBlocks, readItems } from '../edit-content/blocks';
import { useView } from '../view-modes/store';
import {
  collectSeen,
  countIn,
  findMatches,
  inRegion,
  indexPage,
  planPage,
  regionOf,
  replaceOnPage,
  type FindOptions,
  type Match,
  type PageText,
  type Region,
  type SeenCodes,
} from './engine';
import type { Pt } from '../edit-content/blocks';
import { useFr, type Step, type StepItem } from './store';

export interface Index {
  pages: (PageText | null)[];
  seen: SeenCodes;
}

let cached: { pages: unknown; annots: unknown; index: Promise<Index> } | null = null;

/** The document's text, read from the bytes Save would write (cached until the document changes). */
export function readIndex(): Promise<Index> {
  const s = state();
  if (cached && cached.pages === s.pages && cached.annots === s.annots) return cached.index;
  const index = (async () => {
    await loadFaces();
    const doc = await PDFDocument.load(await currentPdfBytes(), { ignoreEncryption: true, updateMetadata: false });
    const seen: SeenCodes = new WeakMap();
    const pages = doc.getPages().map((_, i) => {
      try {
        const pt = indexPage(doc, i);
        collectSeen(pt, seen);
        return pt;
      } catch (e) {
        console.error('could not read page', i + 1, e);
        return null;
      }
    });
    return { pages, seen };
  })();
  cached = { pages: s.pages, annots: s.annots, index };
  index.catch(() => (cached = null));
  return index;
}

const lineCache = new Map<string, Promise<string[]>>();

/** Lines of a page as pdf.js reads them: used to count text whose font Kagiz cannot decode. */
export function pdfjsLines(i: number): Promise<string[]> {
  const p = state().pages[i];
  const key = `${p.srcId}:${p.index}`;
  let hit = lineCache.get(key);
  if (!hit) {
    hit = (async () => makeBlocks(await readItems(await pageProxy(i))).flatMap((b) => b.lines.map((l) => l.text)))().catch(() => []);
    lineCache.set(key, hit);
  }
  return hit;
}

export interface Summary {
  matches: Match[];
  /** match id -> why it cannot be replaced exactly */
  why: Map<string, string>;
  /** pages whose text could only be found by pdf.js: [page, count] */
  unreadable: [number, number][];
  substituted: boolean;
}

/** Matches in `pages`, and which of them can be replaced exactly. */
export async function summarise(idx: Index, pages: number[], o: FindOptions, replacement: string): Promise<Summary> {
  const matches: Match[] = [];
  const why = new Map<string, string>();
  const unreadable: [number, number][] = [];
  let substituted = false;
  for (const i of pages) {
    const pt = idx.pages[i];
    const ms = pt ? findMatches(pt, o) : [];
    if (pt && ms.length) {
      for (const p of planPage(pt, ms, replacement, idx.seen)) {
        if (p.why) why.set(p.match.id, p.why);
        if (p.substituted) substituted = true;
      }
    }
    matches.push(...ms);
    if (!pt || pt.unreadable) {
      const lines = await pdfjsLines(i);
      const n = lines.reduce((s, l) => s + countIn(l, o), 0);
      if (n > ms.length) unreadable.push([i, n - ms.length]);
    }
  }
  return { matches, why, unreadable, substituted };
}

export const pageList = (pages: number[]) => {
  const ns = [...new Set(pages)].sort((a, b) => a - b).map((p) => p + 1);
  return ns.length > 6 ? `${ns.slice(0, 6).join(', ')} and ${ns.length - 6} more` : ns.join(', ');
};

const matchWord = (n: number) => (n === 1 ? 'match' : 'matches');

/** Changes every match that can be changed exactly, as one undo step, and says what happened. */
export async function replaceAll(o: FindOptions, replacement: string, pages: number[], unreadable: [number, number][]) {
  let replaced = 0;
  let substituted = false;
  const failedPages: number[] = [];
  let failed = 0;
  const ok = await transformDocument('Replacing text', async (doc, progress) => {
    await loadFaces();
    const seen: SeenCodes = new WeakMap();
    doc.getPages().forEach((_, i) => {
      try {
        collectSeen(indexPage(doc, i), seen);
      } catch {
        /* an unreadable page simply adds nothing */
      }
    });
    for (const [k, i] of pages.entries()) {
      if (pages.length > 3) progress(`Replacing text, page ${k + 1} of ${pages.length}`);
      const r = replaceOnPage(doc, i, o, replacement, seen);
      replaced += r.replaced.length;
      if (r.replaced.some((p) => p.substituted)) substituted = true;
      if (r.failed.length) {
        failed += r.failed.length;
        failedPages.push(i);
      }
    }
    if (!replaced) throw new Error('None of the matches could be changed exactly.');
  });
  if (!ok) return;
  for (const [i, n] of unreadable) {
    failed += n;
    failedPages.push(i);
  }
  const total = replaced + failed;
  let text = failed
    ? `Replaced ${replaced} of ${total}. ${failed} could not be changed exactly and ${failed === 1 ? 'was' : 'were'} left as ${failed === 1 ? 'it is' : 'they are'} (${failedPages.length === 1 ? 'page' : 'pages'} ${pageList(failedPages)})`
    : `Replaced ${replaced} ${matchWord(replaced)}`;
  if (substituted) text += '. The original font could not draw the new text everywhere, so Noto Sans is used there';
  notify(text);
}

/* ---------- one by one ---------- */

export { useFr, type StepItem };

async function reveal(m: Match) {
  const s = state();
  if (s.mode !== 'read') s.setMode('read');
  try {
    const proxy = await pageProxy(m.pageIndex);
    const page = state().pages[m.pageIndex];
    const vp = proxy.getViewport({ scale: 1, rotation: (proxy.rotate + page.rot + useView.getState().rot) % 360 });
    const y = Math.min(...m.quad.map((q) => vp.convertToViewportPoint(q[0], q[1])[1]));
    state().goTo(m.pageIndex, y);
  } catch {
    state().goTo(m.pageIndex);
  }
}

export async function startSteps(idx: Index, o: FindOptions, replacement: string, pages: number[]) {
  const items: StepItem[] = [];
  for (const i of pages) {
    const pt = idx.pages[i];
    if (!pt) continue;
    const ms = findMatches(pt, o);
    if (!ms.length) continue;
    for (const p of planPage(pt, ms, replacement, idx.seen)) items.push({ match: p.match, why: p.why });
  }
  if (!items.length) {
    notify('No matches to replace');
    return;
  }
  useFr.getState().set({ step: { o, replacement, pages, items, cur: 0, replaced: 0, skipped: 0, regions: [], docPages: state().pages } });
  await reveal(items[0].match);
}

function finish(st: Step) {
  useFr.getState().set({ step: null });
  const parts = [`Replaced ${st.replaced} ${matchWord(st.replaced)}`];
  if (st.skipped) parts.push(`skipped ${st.skipped}`);
  notify(parts.join(', '));
}

function advance(st: Step, next: Partial<Step>) {
  const s = { ...st, ...next };
  if (s.cur >= s.items.length) {
    finish(s);
    return;
  }
  useFr.getState().set({ step: s });
  void reveal(s.items[s.cur].match);
}

export function skipCurrent() {
  const st = useFr.getState().step;
  if (st) advance(st, { cur: st.cur + 1, skipped: st.skipped + 1 });
}

export function stopSteps() {
  const st = useFr.getState().step;
  if (st) finish(st);
}

let working = false;

/** Replaces the current match (one undo step) and moves on to the next one. */
export async function replaceCurrent() {
  const st = useFr.getState().step;
  if (!st || working) return;
  const item = st.items[st.cur];
  if (item.why) return;
  const pi = item.match.pageIndex;
  working = true;
  let fresh: StepItem[] = [];
  let region: Region | null = null;
  let regions = st.regions;
  let start = 0;
  try {
    const ok = await transformDocument('Replacing text', async (doc) => {
      await loadFaces();
      const seen: SeenCodes = new WeakMap();
      doc.getPages().forEach((_, i) => {
        try {
          collectSeen(indexPage(doc, i), seen);
        } catch {
          /* nothing to learn from this page */
        }
      });
      const r = replaceOnPage(doc, pi, st.o, st.replacement, seen, (m) => m.id === item.match.id);
      if (!r.replaced.length) throw new Error(r.failed[0]?.why ? `It ${r.failed[0].why}.` : 'The text was not found again.');
      region = regionOf(r.replaced[0], r.pt);
      regions = [...st.regions, region];
      // read the changed page again; the new text itself is not offered again
      const pt = indexPage(doc, pi);
      const ms = findMatches(pt, st.o).filter((m) => !inRegion(m, pt, regions));
      const plans = ms.length ? planPage(pt, ms, st.replacement, seen) : [];
      fresh = plans.map((p) => ({ match: p.match, why: p.why }));
      // the matches after the replaced one come next; earlier ones stay behind
      const r0 = region!;
      const tSeg = pt.segments.findIndex(
        (sg) => sg.dir[0] * r0.dir[0] + sg.dir[1] * r0.dir[1] > 0.999 && Math.abs(sg.b - r0.b) < 0.3 * sg.size && r0.a0 >= sg.a0 - 0.5 && r0.a0 <= sg.a1 + 0.5,
      );
      const n: Pt = [-r0.dir[1], r0.dir[0]];
      const rAt: Pt = [r0.dir[0] * r0.a1 + n[0] * r0.b, r0.dir[1] * r0.a1 + n[1] * r0.b];
      const isAfter = (m: Match) => {
        if (tSeg >= 0) return m.seg > tSeg || (m.seg === tSeg && pt.segments[m.seg].glyphs[m.g0].a0 >= r0.a1 - 0.5);
        return m.at[1] < rAt[1] - 0.5 || (Math.abs(m.at[1] - rAt[1]) <= 0.5 && m.at[0] >= rAt[0] - 0.5);
      };
      const k = fresh.findIndex((f) => isAfter(f.match));
      start = k < 0 ? fresh.length : k;
    });
    if (!ok) return;
    const beforePage = st.items.filter((x) => x.match.pageIndex < pi);
    const afterPage = st.items.filter((x) => x.match.pageIndex > pi);
    const items = [...beforePage, ...fresh, ...afterPage];
    advance(st, { items, cur: beforePage.length + start, replaced: st.replaced + 1, regions, docPages: state().pages });
  } finally {
    working = false;
  }
}

/** Everything still ahead in one undo step. */
export async function replaceRest() {
  const st = useFr.getState().step;
  if (!st) return;
  const rest = st.items.slice(st.cur).filter((x) => !x.why);
  const ids = new Set(rest.map((x) => x.match.id));
  const pages = [...new Set(rest.map((x) => x.match.pageIndex))];
  let replaced = 0;
  useFr.getState().set({ step: null });
  const ok = await transformDocument('Replacing text', async (doc) => {
    await loadFaces();
    const seen: SeenCodes = new WeakMap();
    doc.getPages().forEach((_, i) => {
      try {
        collectSeen(indexPage(doc, i), seen);
      } catch {
        /* nothing to learn from this page */
      }
    });
    for (const i of pages) replaced += replaceOnPage(doc, i, st.o, st.replacement, seen, (m) => ids.has(m.id)).replaced.length;
  });
  if (ok) {
    const total = st.replaced + replaced;
    const left = st.items.length - st.cur - replaced;
    notify(`Replaced ${total} ${matchWord(total)}${left > 0 ? `. ${left} could not be changed exactly and ${left === 1 ? 'was' : 'were'} left as ${left === 1 ? 'it is' : 'they are'}` : ''}`);
  }
}

/** A replacement is being written right now (the document is about to change on purpose). */
export const stepWorking = () => working;
