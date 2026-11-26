import { create } from 'zustand';
import type { Align } from './write';
import type { Pt } from './blocks';
import type { BlockInfo } from './analysis';
import type { RGB } from './write';

export const EDIT = 'edit-content.edit';
export const TEXT = 'edit-content.text';
export const IMAGE = 'edit-content.image';
export const LINK = 'edit-content.link';
export type EcTool = typeof EDIT | typeof TEXT | typeof IMAGE | typeof LINK;
export const isEcTool = (t: string): t is EcTool => t === EDIT || t === TEXT || t === IMAGE || t === LINK;

export interface Style {
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: Align;
}

/** An open text box. */
export interface Draft {
  kind: 'new' | 'block';
  pageKey: string;
  /** for 'block': the block being edited */
  blockId?: string;
  /** for 'new': top-left corner in page space, and the page-space directions of the screen's right and down */
  at?: Pt;
  u?: Pt;
  v?: Pt;
  /** for 'block': what was read from the page, and the colour behind it */
  info?: BlockInfo;
  bg?: RGB;
  text: string;
  original: string;
  style: Style;
  originalStyle: Style;
  /** the user picked a colour (otherwise the original colour is kept exactly) */
  colorTouched: boolean;
}

export interface Selection {
  kind: 'block' | 'image';
  pageKey: string;
  id: string;
}

interface EcState {
  last: EcTool;
  draft: Draft | null;
  sel: Selection | null;
  /** formatting for new text, remembered for the session */
  style: Style;
  /** a picked picture waiting to be placed */
  pending: { name: string; bytes: Uint8Array; png: boolean; w: number; h: number; url: string } | null;
  /** after a commit, select what is found here once the page is analysed again */
  reselect: { pageIndex: number; kind: 'image' | 'block'; at: Pt } | null;
  /** the font substitution note was shown in this session */
  toldFont: boolean;
  /** bumps when analyses must be recomputed */
  epoch: number;
  set: (p: Partial<EcState>) => void;
  setStyle: (p: Partial<Style>) => void;
}

export const useEc = create<EcState>((set, get) => ({
  last: EDIT,
  draft: null,
  sel: null,
  style: { size: 12, color: '#191d1c', bold: false, italic: false, align: 'left' },
  pending: null,
  reselect: null,
  toldFont: false,
  epoch: 0,
  set: (p) => set(p),
  setStyle: (p) => {
    const d = get().draft;
    if (d) {
      set({ draft: { ...d, style: { ...d.style, ...p }, colorTouched: d.colorTouched || 'color' in p } });
      if (d.kind === 'new') set({ style: { ...get().style, ...p } });
    } else set({ style: { ...get().style, ...p } });
  },
}));

/**
 * Per-document caches register their reset here when their module loads, so a document
 * change can drop them without importing (and paying for) the analysis code.
 */
export const documentResets = new Set<() => void>();

// test handle for scripts/ui-test.mjs (development builds only)
if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__kagizEditContent = useEc;
