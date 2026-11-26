// View settings the app store does not have. They change how pages are shown,
// never the file. Layout and night mode are remembered between sessions.
import { create } from 'zustand';

/** single = one column, scrolling; two = pairs side by side; cover = pairs after a lone cover; page = one page at a time */
export type Layout = 'single' | 'two' | 'cover' | 'page';

export const LAYOUTS: { id: Layout; title: string; short: string }[] = [
  { id: 'single', title: 'Single page, scrolling', short: 'Single page' },
  { id: 'two', title: 'Two pages, scrolling', short: 'Two pages' },
  { id: 'cover', title: 'Two pages with cover page', short: 'Two pages with cover' },
  { id: 'page', title: 'One page at a time', short: 'One page at a time' },
];

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* storage may be unavailable */
  }
};

const savedLayout = read('kagiz.layout');

interface ViewState {
  layout: Layout;
  night: boolean;
  /** extra rotation of every page on screen only, for this session */
  rot: 0 | 90 | 180 | 270;
  presenting: boolean;
  /** Space is held down: temporary hand tool */
  spacePan: boolean;
  setLayout: (l: Layout) => void;
  toggleNight: () => void;
  rotateView: (delta: 90 | -90) => void;
  resetRotation: () => void;
  setPresenting: (on: boolean) => void;
  setSpacePan: (on: boolean) => void;
}

export const useView = create<ViewState>((set, get) => ({
  layout: LAYOUTS.some((l) => l.id === savedLayout) ? (savedLayout as Layout) : 'single',
  night: read('kagiz.night') === '1',
  rot: 0,
  presenting: false,
  spacePan: false,
  setLayout: (layout) => {
    write('kagiz.layout', layout);
    set({ layout });
  },
  toggleNight: () => {
    const night = !get().night;
    write('kagiz.night', night ? '1' : '0');
    set({ night });
  },
  rotateView: (delta) => set((s) => ({ rot: ((((s.rot + delta) % 360) + 360) % 360) as ViewState['rot'] })),
  resetRotation: () => set({ rot: 0 }),
  setPresenting: (presenting) => set({ presenting }),
  setSpacePan: (spacePan) => get().spacePan !== spacePan && set({ spacePan }),
}));

export const view = () => useView.getState();
