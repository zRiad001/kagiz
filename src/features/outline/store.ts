// The bookmark tree. It is read from the file(s) the document came from and lives
// here from then on, so that it survives page reordering, deletion and rebuilds
// (each page target keeps the names the page had before). Edits stay here until Save
// writes them into the file (see write.ts).
import { create } from 'zustand';
import { whenIdle } from '../api';
import { getSource, state, useStore, type PageRef } from '../app';
import { resolveDest, type Target } from './dest';

export interface BNode {
  id: string;
  title: string;
  target: Target | null;
  /** a web address instead of a page */
  url?: string | null;
  bold?: boolean;
  italic?: boolean;
  /** 0..1 */
  color?: [number, number, number] | null;
  open: boolean;
  children: BNode[];
}

interface OutlineState {
  nodes: BNode[];
  loading: boolean;
  /** the user changed the tree: Save must write it */
  edited: boolean;
  /** source the untouched tree was read from (the file already has it), else null */
  origin: string | null;
  /** source ids the tree was built from, in order */
  loadedFor: string;
  /** keyboard / click selection in the panel */
  selected: string | null;
  /** id of the node being renamed */
  renaming: string | null;
}

export const useOutline = create<OutlineState>(() => ({
  nodes: [],
  loading: false,
  edited: false,
  origin: null,
  loadedFor: '',
  selected: null,
  renaming: null,
}));

const o = () => useOutline.getState();
let idSeq = 0;
export const newId = () => `b${++idSeq}`;

/* ---------- reading ---------- */

interface PdfOutlineItem {
  title: string;
  bold?: boolean;
  italic?: boolean;
  color?: Uint8ClampedArray | number[] | null;
  dest?: unknown;
  url?: string | null;
  unsafeUrl?: string | null;
  count?: number;
  items: PdfOutlineItem[];
}

async function readSource(srcId: string): Promise<BNode[]> {
  const { pdf } = getSource(srcId);
  const outline = ((await pdf.getOutline()) ?? []) as PdfOutlineItem[];
  const conv = async (it: PdfOutlineItem): Promise<BNode> => {
    const c = it.color;
    const color: [number, number, number] | null =
      c && c.length === 3 && (c[0] || c[1] || c[2]) ? [c[0] / 255, c[1] / 255, c[2] / 255] : null;
    return {
      id: newId(),
      title: (it.title ?? '').replace(/\s+/g, ' ').trim() || 'Untitled',
      target: it.dest ? await resolveDest(pdf, srcId, it.dest) : null,
      url: it.url ?? null,
      bold: !!it.bold,
      italic: !!it.italic,
      color,
      // the file says which entries start open (count > 0)
      open: (it.count ?? 0) > 0,
      children: await Promise.all((it.items ?? []).map(conv)),
    };
  };
  return Promise.all(outline.map(conv));
}

const sourcesOf = (pages: PageRef[]) => [...new Set(pages.map((p) => p.srcId))];

let loadSeq = 0;
async function reload(pages: PageRef[]) {
  const ids = sourcesOf(pages);
  const mine = ++loadSeq;
  useOutline.setState({ loading: true, loadedFor: ids.join(',') });
  try {
    const per = await Promise.all(ids.map(async (id) => ({ id, nodes: await readSource(id).catch(() => [] as BNode[]) })));
    if (mine !== loadSeq) return;
    const withItems = per.filter((p) => p.nodes.length);
    let nodes: BNode[];
    if (withItems.length > 1) {
      // several files merged: one group per file
      nodes = withItems.map(({ id, nodes: kids }) => ({
        id: newId(),
        title: getSource(id).name.replace(/\.pdf$/i, ''),
        target: { srcId: id, index: 0 },
        open: true,
        children: kids,
      }));
    } else {
      nodes = withItems[0]?.nodes ?? [];
    }
    useOutline.setState({ nodes, loading: false, origin: ids.length === 1 ? ids[0] : null, selected: null, renaming: null });
  } catch (e) {
    console.error(e);
    if (mine === loadSeq) useOutline.setState({ nodes: [], loading: false, origin: null });
  }
}

/** Brings the tree up to date with the page list. */
export function sync() {
  const pages = state().pages;
  if (!pages.length) {
    loadSeq++;
    useOutline.setState({ nodes: [], loading: false, edited: false, origin: null, loadedFor: '', selected: null, renaming: null });
    return;
  }
  const ids = sourcesOf(pages).join(',');
  if (ids === o().loadedFor) return;
  if (o().edited) {
    useOutline.setState({ loadedFor: ids });
    return;
  }
  // Reading the tree is off the first-paint path: it waits for an idle moment. Until
  // then the tree counts as loading (the panel and the preferences wait for that).
  cancelPending();
  const mine = ++loadSeq;
  useOutline.setState({ loading: true, loadedFor: ids });
  cancelPending = whenIdle(() => {
    cancelPending = () => {};
    if (mine === loadSeq) void reload(state().pages);
  }, 1000);
}

let cancelPending: () => void = () => {};

export function resetForNewDocument() {
  cancelPending();
  loadSeq++;
  past.length = 0;
  future.length = 0;
  useOutline.setState({ nodes: [], loading: false, edited: false, origin: null, loadedFor: '', selected: null, renaming: null });
  sync();
}

/**
 * True when Save has to write the tree: the user edited it, or the output will not
 * carry the original outline intact (pages reordered, removed, merged or rebuilt).
 */
export function needsWrite(): boolean {
  const { nodes, edited, origin } = useOutline.getState();
  if (edited) return true;
  if (!nodes.length) return false;
  const pages = state().pages;
  if (!origin || !pages.length) return true;
  let total = 0;
  try {
    total = getSource(origin).pdf.numPages;
  } catch {
    return true;
  }
  const intact = pages.length === total && pages.every((p, i) => p.srcId === origin && p.index === i);
  return !intact;
}

/** Visits every node (depth first, in reading order). */
export function walk(nodes: BNode[], fn: (n: BNode, parent: BNode | null, level: number) => void, parent: BNode | null = null, level = 0) {
  for (const n of nodes) {
    fn(n, parent, level);
    walk(n.children, fn, n, level + 1);
  }
}

// When the whole document is swapped for rebuilt bytes (any "transform" tool), every
// page gets a new source. The page at the same position is the same page, so the
// targets learn its new name; undo brings the old names back and they still work.
let subscribed = false;
export function watchPages() {
  if (subscribed) return;
  subscribed = true;
  let prevPages = useStore.getState().pages;
  useStore.subscribe((s) => {
    if (s.pages === prevPages) return;
    const prev = prevPages;
    prevPages = s.pages;
    const before = new Set(prev.map((p) => p.srcId));
    const rebuilt =
      prev.length > 0 &&
      s.pages.length === prev.length &&
      s.pages.every((p) => !before.has(p.srcId)) &&
      new Set(s.pages.map((p) => p.srcId)).size === 1;
    if (rebuilt && o().nodes.length) {
      const map = new Map<string, [string, number]>();
      prev.forEach((p, i) => map.set(`${p.srcId}:${p.index}`, [s.pages[i].srcId, s.pages[i].index]));
      const learn = (t: Target | null) => {
        if (!t) return t;
        const names: [string, number][] = [[t.srcId, t.index], ...(t.alias ?? [])];
        const add = names.map(([a, b]) => map.get(`${a}:${b}`)).find(Boolean);
        return add ? { ...t, alias: [...(t.alias ?? []), add] } : t;
      };
      const fix = (ns: BNode[]): BNode[] => ns.map((n) => ({ ...n, target: learn(n.target), children: fix(n.children) }));
      // the rebuilt file may or may not still carry the outline: let Save write ours
      useOutline.setState({ nodes: fix(o().nodes), origin: null, loadedFor: sourcesOf(s.pages).join(',') });
      return;
    }
    sync();
  });
  sync();
}

/* ---------- editing ---------- */

type Where = 'before' | 'after' | 'inside';

/** Removes a node from the tree; returns the new tree and the node. */
function detach(nodes: BNode[], id: string): [BNode[], BNode | null] {
  let found: BNode | null = null;
  const rec = (ns: BNode[]): BNode[] =>
    ns.flatMap((n) => {
      if (n.id === id) {
        found = n;
        return [];
      }
      return [{ ...n, children: rec(n.children) }];
    });
  const out = rec(nodes);
  return [out, found];
}

function insert(nodes: BNode[], node: BNode, refId: string | null, where: Where): BNode[] {
  if (!refId) return where === 'before' ? [node, ...nodes] : [...nodes, node];
  const rec = (ns: BNode[]): BNode[] =>
    ns.flatMap((n) => {
      if (n.id === refId) {
        if (where === 'inside') return [{ ...n, open: true, children: [...n.children, node] }];
        return where === 'before' ? [node, n] : [n, node];
      }
      return [{ ...n, children: rec(n.children) }];
    });
  return rec(nodes);
}

export function findNode(nodes: BNode[], id: string | null): { node: BNode; parent: BNode | null; siblings: BNode[]; i: number } | null {
  if (!id) return null;
  const rec = (ns: BNode[], parent: BNode | null): ReturnType<typeof findNode> => {
    for (let i = 0; i < ns.length; i++) {
      if (ns[i].id === id) return { node: ns[i], parent, siblings: ns, i };
      const r = rec(ns[i].children, ns[i]);
      if (r) return r;
    }
    return null;
  };
  return rec(nodes, null);
}

// Bookmark edits are not part of the document's undo history; the panel has its own
// (Ctrl+Z / Ctrl+Y while the bookmark list has the focus).
const past: BNode[][] = [];
const future: BNode[][] = [];

const edit = (nodes: BNode[], extra: Partial<OutlineState> = {}) => {
  past.push(o().nodes);
  if (past.length > 50) past.shift();
  future.length = 0;
  useOutline.setState({ nodes, edited: true, ...extra });
  state().markDirty();
};

/** -1 undoes the last bookmark edit, 1 redoes it. False when there is nothing to do. */
export function undoOutline(dir: 1 | -1): boolean {
  const from = dir < 0 ? past : future;
  const to = dir < 0 ? future : past;
  const snap = from.pop();
  if (!snap) return false;
  to.push(o().nodes);
  useOutline.setState({ nodes: snap, edited: true, renaming: null });
  return true;
}

export const outline = {
  setOpen(id: string, open: boolean) {
    const rec = (ns: BNode[]): BNode[] => ns.map((n) => (n.id === id ? { ...n, open } : { ...n, children: rec(n.children) }));
    useOutline.setState({ nodes: rec(o().nodes) });
  },
  setAllOpen(open: boolean) {
    const rec = (ns: BNode[]): BNode[] => ns.map((n) => ({ ...n, open: n.children.length ? open : n.open, children: rec(n.children) }));
    useOutline.setState({ nodes: rec(o().nodes) });
  },
  select(id: string | null) {
    useOutline.setState({ selected: id });
  },
  add(node: BNode, refId: string | null, where: Where) {
    edit(insert(o().nodes, node, refId, where), { selected: node.id });
  },
  rename(id: string, title: string) {
    const t = title.replace(/\s+/g, ' ').trim();
    if (!t) return;
    const rec = (ns: BNode[]): BNode[] => ns.map((n) => (n.id === id ? { ...n, title: t } : { ...n, children: rec(n.children) }));
    edit(rec(o().nodes));
  },
  setTarget(id: string, target: Target) {
    const rec = (ns: BNode[]): BNode[] => ns.map((n) => (n.id === id ? { ...n, target, url: null } : { ...n, children: rec(n.children) }));
    edit(rec(o().nodes));
  },
  remove(id: string) {
    const f = findNode(o().nodes, id);
    if (!f) return;
    // select a neighbour so the keyboard can carry on
    const next = f.siblings[f.i + 1] ?? f.siblings[f.i - 1] ?? f.parent;
    edit(detach(o().nodes, id)[0], { selected: next?.id ?? null });
  },
  /** Moves a node before / after / into another one. */
  moveTo(id: string, refId: string, where: Where) {
    if (id === refId) return;
    const f = findNode(o().nodes, id);
    // never into its own subtree
    if (!f || findNode(f.node.children, refId)) return;
    const [rest, node] = detach(o().nodes, id);
    if (!node) return;
    edit(insert(rest, node, refId, where), { selected: id });
  },
  /** Alt+Up / Alt+Down: swap with the neighbour. */
  shift(id: string, dir: 1 | -1) {
    const f = findNode(o().nodes, id);
    if (!f) return;
    const other = f.siblings[f.i + dir];
    if (other) outline.moveTo(id, other.id, dir > 0 ? 'after' : 'before');
  },
  /** Alt+Right: becomes the last child of the previous sibling. Alt+Left: moves out after its parent. */
  indent(id: string, dir: 1 | -1) {
    const f = findNode(o().nodes, id);
    if (!f) return;
    if (dir > 0) {
      const prev = f.siblings[f.i - 1];
      if (prev) outline.moveTo(id, prev.id, 'inside');
    } else if (f.parent) {
      outline.moveTo(id, f.parent.id, 'after');
    }
  },
};
