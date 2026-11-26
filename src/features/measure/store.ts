import { create } from 'zustand';
import { state } from '../app';
import type { Kind, Unit } from './geometry';

export interface Measurement {
  id: string;
  pageKey: string;
  kind: Kind;
  /** x0, y0, x1, y1, ... in PDF user space */
  pts: number[];
}

export interface Draft {
  pageKey: string;
  kind: Kind | 'calibrate';
  pts: number[];
}

export const TOOL: Record<Kind | 'calibrate', string> = {
  distance: 'measure.distance',
  perimeter: 'measure.perimeter',
  area: 'measure.area',
  calibrate: 'measure.calibrate',
};
export const isMeasureTool = (t: string) => t.startsWith('measure.');
export const kindOfTool = (t: string) => t.slice('measure.'.length) as Kind | 'calibrate';

interface MeasureState {
  items: Measurement[];
  sel: string | null;
  draft: Draft | null;
  unit: Unit;
  /** real millimetres per millimetre on the page */
  ratio: number;
  listOpen: boolean;
  last: Kind;
  add: (m: Omit<Measurement, 'id'>) => string;
  remove: (id: string) => void;
  clear: () => void;
  select: (id: string | null) => void;
  setDraft: (d: Draft | null) => void;
  set: (p: Partial<Pick<MeasureState, 'unit' | 'ratio' | 'listOpen' | 'last' | 'items'>>) => void;
}

let seq = 0;

export const useMeasure = create<MeasureState>((set) => ({
  items: [],
  sel: null,
  draft: null,
  unit: 'mm',
  ratio: 1,
  listOpen: false,
  last: 'distance',
  add: (m) => {
    const id = `m${Date.now().toString(36)}${(seq++).toString(36)}`;
    set((s) => ({ items: [...s.items, { ...m, id }] }));
    return id;
  },
  remove: (id) => set((s) => ({ items: s.items.filter((m) => m.id !== id), sel: s.sel === id ? null : s.sel })),
  clear: () => set({ items: [], sel: null, draft: null }),
  select: (sel) => set({ sel }),
  setDraft: (draft) => set({ draft }),
  set: (p) => set(p),
}));

/** Measurements on pages that are still in the document, in page order. */
export function liveItems(): (Measurement & { page: number })[] {
  const order = new Map(state().pages.map((p, i) => [p.key, i]));
  return useMeasure
    .getState()
    .items.filter((m) => order.has(m.pageKey))
    .map((m) => ({ ...m, page: order.get(m.pageKey)! }))
    .sort((a, b) => a.page - b.page);
}

export function setMeasureTool(kind: Kind | 'calibrate') {
  const m = useMeasure.getState();
  if (kind !== 'calibrate') m.set({ last: kind });
  m.setDraft(null);
  state().setTool(TOOL[kind]);
}

// test handle for scripts/ui-test.mjs (development builds only)
if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__kagizMeasure = useMeasure;
