import { create } from 'zustand';
import { state } from '../app';

/** One area to black out. `rect` is [x0, y0, x1, y1] in PDF user space of the page (x0 < x1, y0 < y1). */
export interface Mark {
  id: string;
  pageKey: string;
  rect: [number, number, number, number];
  /** what the user sees in the list: 'Area' or the marked text */
  label: string;
}

export type RedactTool = 'redact.area' | 'redact.text';
export const AREA: RedactTool = 'redact.area';
export const TEXT: RedactTool = 'redact.text';
export const isRedactTool = (t: string) => t === AREA || t === TEXT;

interface RedactState {
  marks: Mark[];
  sel: string | null;
  listOpen: boolean;
  /** the mark tool used last, so "Redact" comes back to it */
  last: RedactTool;
  add: (marks: Omit<Mark, 'id'>[]) => number;
  update: (id: string, rect: Mark['rect']) => void;
  remove: (id: string) => void;
  clear: (pageKeys?: Set<string>) => void;
  select: (id: string | null) => void;
  setListOpen: (open: boolean) => void;
  setLast: (t: RedactTool) => void;
}

let seq = 0;
const newId = () => `r${Date.now().toString(36)}${(seq++).toString(36)}`;

const same = (a: Mark['rect'], b: Mark['rect']) => a.every((v, i) => Math.abs(v - b[i]) < 0.5);

export const useRedact = create<RedactState>((set, get) => ({
  marks: [],
  sel: null,
  listOpen: false,
  last: AREA,
  add: (incoming) => {
    const cur = get().marks;
    const fresh: Mark[] = [];
    for (const m of incoming) {
      const dup = [...cur, ...fresh].some((x) => x.pageKey === m.pageKey && same(x.rect, m.rect));
      if (!dup) fresh.push({ ...m, id: newId() });
    }
    if (fresh.length) set({ marks: [...cur, ...fresh], sel: fresh.length === 1 ? fresh[0].id : get().sel });
    return fresh.length;
  },
  update: (id, rect) => set((s) => ({ marks: s.marks.map((m) => (m.id === id ? { ...m, rect } : m)) })),
  remove: (id) => set((s) => ({ marks: s.marks.filter((m) => m.id !== id), sel: s.sel === id ? null : s.sel })),
  clear: (keys) => set((s) => ({ marks: keys ? s.marks.filter((m) => !keys.has(m.pageKey)) : [], sel: null })),
  select: (sel) => set({ sel }),
  setListOpen: (listOpen) => set({ listOpen }),
  setLast: (last) => set({ last }),
}));

/** Marks on pages that are still in the document, in page order. */
export function liveMarks() {
  const s = state();
  const order = new Map(s.pages.map((p, i) => [p.key, i]));
  return useRedact
    .getState()
    .marks.filter((m) => order.has(m.pageKey))
    .sort((a, b) => order.get(a.pageKey)! - order.get(b.pageKey)! || b.rect[3] - a.rect[3]);
}

export function setRedactTool(t: RedactTool) {
  useRedact.getState().setLast(t);
  state().setTool(t);
}

/** Normalises two corner points into [x0, y0, x1, y1]. */
export function rectOf(ax: number, ay: number, bx: number, by: number): Mark['rect'] {
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}

// test handle for scripts/ui-test.mjs (development builds only)
if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__kagizRedact = useRedact;
