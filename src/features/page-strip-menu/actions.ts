// What the page strip's menu and keys do. Every change goes through the store's
// own undoable actions (rotate, remove, move, editPages, insertDocument).
import { freshKey, notify, PDFDocument, state, viewSize, type PageRef } from '../app';

const plural = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;

/** Keys of `keys` in document order. */
const inOrder = (keys: string[]) => {
  const set = new Set(keys);
  return state()
    .pages.filter((p) => set.has(p.key))
    .map((p) => p.key);
};

export function rotatePages(keys: string[], delta: 90 | -90) {
  state().rotate(keys, delta);
}

export function deletePages(keys: string[]) {
  const s = state();
  if (!keys.length) return;
  if (keys.length >= s.pages.length) {
    notify('A document needs at least one page. Keep one page or close the document instead.', 'error');
    return;
  }
  s.remove(keys);
  s.select([], null);
  notify(`Deleted ${plural(keys.length)}`);
}

export function duplicatePages(keys: string[]) {
  const s = state();
  const ordered = inOrder(keys);
  if (!ordered.length) return;
  const idx = ordered.map((k) => s.pages.findIndex((p) => p.key === k));
  const copies: PageRef[] = idx.map((i) => ({ ...s.pages[i], key: freshKey() }));
  const keyOf = new Map(idx.map((i, n) => [s.pages[i].key, copies[n].key]));
  // annotations come along with their page
  const marks = s.annots
    .filter((a) => keyOf.has(a.pageKey))
    .map((a) => ({ ...a, id: `${a.id}-${keyOf.get(a.pageKey)}`, pageKey: keyOf.get(a.pageKey)! }));
  const at = idx[idx.length - 1] + 1;
  s.editPages([...s.pages.slice(0, at), ...copies, ...s.pages.slice(at)], marks.length ? [...s.annots, ...marks] : undefined);
  state().select([], null);
  state().goTo(at);
  notify(`Duplicated ${plural(copies.length)}`);
}

/** A blank page the size of `like` (as it is shown), right after it. */
export async function insertBlankAfter(key: string) {
  const s = state();
  const i = s.pages.findIndex((p) => p.key === key);
  if (i < 0) return;
  const [w, h] = viewSize(s.pages[i]);
  try {
    const doc = await PDFDocument.create();
    doc.addPage([w, h]);
    await state().insertDocument('Blank page.pdf', await doc.save(), i + 1);
    state().select([], null);
    state().goTo(i + 1);
    notify('Blank page inserted');
  } catch (e) {
    console.error(e);
    notify('Could not insert a blank page.', 'error');
  }
}

export function extractPages(keys: string[]) {
  void state().extract(inOrder(keys));
}

export function movePages(keys: string[], to: number) {
  state().move(inOrder(keys), to);
}

export function openInOrganiser(keys: string[]) {
  const s = state();
  s.select(inOrder(keys), keys[0] ?? null);
  s.setMode('pages');
}

/** The pages a command acts on: the selection, or the page in view. */
export function targetKeys(): string[] {
  const s = state();
  if (s.selected.length) return inOrder(s.selected);
  const p = s.pages[s.current];
  return p ? [p.key] : [];
}
