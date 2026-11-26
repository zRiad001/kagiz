// What happens when an edit is finished: each completed change becomes one undo step
// through transformDocument, and the user is told plainly what was done.
import { notify, state, transformDocument, type PageRef } from '../app';
import type { Viewport } from '../api';
import type { Analysis, BlockInfo, ImageInfo } from './analysis';
import type { Pt } from './blocks';
import type { M } from './content';
import { addImage, addLink, addText, chooseFont, editBlock, editImage, type LinkTarget, type RGB, type TextStyle } from './write';
import { useEc, type Draft, type Style } from './store';

/** What each mounted page layer knows, so actions can convert coordinates and sample colours. */
export interface LayerInfo {
  el: HTMLElement;
  unit: Viewport;
  scale: number;
  page: PageRef;
  analysis: Analysis | null;
}
export const layers = new Map<string, LayerInfo>();

export const pageIndexOf = (key: string) => state().pages.findIndex((p) => p.key === key);

export const hexToRgb = (h: string): RGB => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(h);
  if (!m) return [0, 0, 0];
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
};

const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Background (most common colour just outside the quad) and ink (most distinct colour inside). */
export function sampleColors(pageKey: string, quad: Pt[]): { bg: RGB; ink: string } {
  const L = layers.get(pageKey);
  const canvas = L?.el.parentElement?.querySelector('.page-paper canvas') as HTMLCanvasElement | null;
  if (!L || !canvas) return { bg: [1, 1, 1], ink: '#000000' };
  const k = canvas.width / L.el.clientWidth;
  const pts = quad.map((p) => {
    const [x, y] = L.unit.convertToViewportPoint(p[0], p[1]);
    return [x * L.scale * k, y * L.scale * k];
  });
  const x0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0]))) - 3);
  const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1]))) - 3);
  const x1 = Math.min(canvas.width, Math.ceil(Math.max(...pts.map((p) => p[0]))) + 3);
  const y1 = Math.min(canvas.height, Math.ceil(Math.max(...pts.map((p) => p[1]))) + 3);
  if (x1 - x0 < 2 || y1 - y0 < 2) return { bg: [1, 1, 1], ink: '#000000' };
  let data: Uint8ClampedArray;
  try {
    data = canvas.getContext('2d')!.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  } catch {
    return { bg: [1, 1, 1], ink: '#000000' };
  }
  const w = x1 - x0;
  const h = y1 - y0;
  const counts = new Map<number, { n: number; r: number; g: number; b: number }>();
  const ring = (x: number, y: number) => x < 2 || y < 2 || x >= w - 2 || y >= h - 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!ring(x, y)) continue;
      const i = (y * w + x) * 4;
      const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
      const c = counts.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      c.n++;
      c.r += data[i];
      c.g += data[i + 1];
      c.b += data[i + 2];
      counts.set(key, c);
    }
  let best = { n: 0, r: 255, g: 255, b: 255 };
  for (const c of counts.values()) if (c.n > best.n) best = c;
  const bg = best.n ? [best.r / best.n, best.g / best.n, best.b / best.n] : [255, 255, 255];
  let ink = [0, 0, 0];
  let far = -1;
  for (let y = 3; y < h - 3; y++)
    for (let x = 3; x < w - 3; x++) {
      const i = (y * w + x) * 4;
      const d = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
      if (d > far) {
        far = d;
        ink = [data[i], data[i + 1], data[i + 2]];
      }
    }
  return { bg: bg.map((v) => v / 255) as RGB, ink: toHex(ink[0], ink[1], ink[2]) };
}

export const blockOf = (pageKey: string, id?: string): BlockInfo | undefined =>
  layers.get(pageKey)?.analysis?.blocks.find((b) => b.block.id === id);
export const imageOf = (pageKey: string, id?: string): ImageInfo | undefined =>
  layers.get(pageKey)?.analysis?.images.find((b) => b.id === id);

/** The font the draft's text will be drawn with, for the hint. */
export function draftFont(d: Draft): { exact: boolean; why?: string; font: string; substitutedFor?: string } | null {
  if (d.kind !== 'block') return null;
  const info = d.info;
  if (!info) return null;
  const c = chooseFont(info.verdict, d.text, toTextStyle(d.style, d.colorTouched));
  return {
    exact: info.verdict.exact,
    why: info.verdict.why,
    font: c.font.kind === 'orig' ? info.fontName || 'the original font' : 'Noto Sans',
    substitutedFor: c.substitutedFor,
  };
}

const toTextStyle = (s: Style, keepColor: boolean): TextStyle => ({
  size: s.size,
  color: keepColor ? hexToRgb(s.color) : null,
  bold: s.bold,
  italic: s.italic,
  align: s.align,
});

const sameStyle = (a: Style, b: Style) =>
  a.size === b.size && a.color === b.color && a.bold === b.bold && a.italic === b.italic && a.align === b.align;

let committing = false;

function tellFont(substitutedFor: string | undefined, done: string) {
  const st = useEc.getState();
  if (substitutedFor && !st.toldFont) {
    st.set({ toldFont: true });
    notify(`${done}. ${substitutedFor} cannot draw the new text, so it is set in Noto Sans instead.`);
  } else notify(done);
}

const coverNote = (why?: string) =>
  `The old text could not be removed${why ? ` (${why})` : ''}, so it was covered instead and is still inside the file.`;

/** Finishes the open text box. Resolves when the document has been updated. */
export async function commitDraft(): Promise<void> {
  const st = useEc.getState();
  const d = st.draft;
  if (!d || committing) return;
  const pageIndex = pageIndexOf(d.pageKey);
  const text = d.text.replace(/\s+$/, '');
  const lines = text.split('\n');
  if (pageIndex < 0) {
    st.set({ draft: null });
    return;
  }
  if (d.kind === 'new') {
    if (!text.trim() || !d.at || !d.u || !d.v) {
      st.set({ draft: null });
      return;
    }
    const { at, u, v } = d;
    committing = true;
    try {
      const ok = await transformDocument('Adding text', (doc) => {
        addText(doc, { pageIndex, lines, at, u, v, style: toTextStyle(d.style, true) });
      });
      if (ok) notify('Text added');
    } finally {
      committing = false;
      useEc.getState().set({ draft: null });
    }
    return;
  }
  const info = d.info;
  if (!info || (text === d.original.replace(/\s+$/, '') && sameStyle(d.style, d.originalStyle))) {
    st.set({ draft: null });
    return;
  }
  const bg = d.bg ?? sampleColors(d.pageKey, info.block.quad).bg;
  committing = true;
  try {
    let res: ReturnType<typeof editBlock> | null = null;
    const deleting = !text.trim();
    const ok = await transformDocument(deleting ? 'Deleting text' : 'Editing text', (doc) => {
      res = editBlock(doc, { pageIndex, block: info.block, lines: deleting ? [] : lines, style: toTextStyle(d.style, d.colorTouched), bg });
    });
    const r = res as ReturnType<typeof editBlock> | null;
    if (ok && r) {
      if (!r.exact) notify(`${deleting ? 'Text deleted' : 'Text edited'}. ${coverNote(r.why)}`);
      else tellFont(r.substitutedFor, deleting ? 'Text deleted' : 'Text edited');
    }
  } finally {
    committing = false;
    useEc.getState().set({ draft: null, sel: null });
  }
}

export async function deleteBlock(pageKey: string, id: string) {
  const info = blockOf(pageKey, id);
  const pageIndex = pageIndexOf(pageKey);
  if (!info || pageIndex < 0) return;
  const { bg } = sampleColors(pageKey, info.block.quad);
  let res: ReturnType<typeof editBlock> | null = null;
  const ok = await transformDocument('Deleting text', (doc) => {
    res = editBlock(doc, { pageIndex, block: info.block, lines: [], style: { size: info.block.size, color: null, bold: false, italic: false, align: 'left' }, bg });
  });
  useEc.getState().set({ sel: null });
  const r = res as ReturnType<typeof editBlock> | null;
  if (ok && r) notify(r.exact ? 'Text deleted' : `Text deleted. ${coverNote(r.why)}`);
}

export async function moveBlock(pageKey: string, id: string, shift: Pt) {
  const info = blockOf(pageKey, id);
  const pageIndex = pageIndexOf(pageKey);
  if (!info || pageIndex < 0) return;
  const { bg } = sampleColors(pageKey, info.block.quad);
  let res: ReturnType<typeof editBlock> | null = null;
  const style: TextStyle = { size: info.block.size, color: null, bold: info.bold, italic: info.italic, align: info.block.align };
  const ok = await transformDocument('Moving text', (doc) => {
    res = editBlock(doc, { pageIndex, block: info.block, lines: info.block.text.split('\n'), style, bg, shift, moveOnly: true });
  });
  const r = res as ReturnType<typeof editBlock> | null;
  if (ok && r) {
    const q = info.block.quad[3];
    useEc.getState().set({ reselect: { pageIndex, kind: 'block', at: [q[0] + shift[0], q[1] + shift[1]] } });
    if (!r.exact) notify(`Text moved. ${coverNote(r.why)}`);
    else tellFont(r.substitutedFor, 'Text moved');
  }
}

export async function changeImage(pageKey: string, id: string, action: { kind: 'delete' } | { kind: 'transform'; tp: M } | { kind: 'replace'; bytes: Uint8Array; png: boolean }) {
  const img = imageOf(pageKey, id);
  const pageIndex = pageIndexOf(pageKey);
  if (!img || pageIndex < 0) return;
  if (!img.removable) {
    notify(`This picture cannot be changed here: ${img.why}.`, 'error');
    return;
  }
  const label = action.kind === 'delete' ? 'Deleting picture' : action.kind === 'replace' ? 'Replacing picture' : 'Moving picture';
  const ok = await transformDocument(label, async (doc) => {
    await editImage(doc, { pageIndex, index: img.index, corners: img.corners, action });
  });
  if (!ok) return;
  if (action.kind === 'delete') {
    useEc.getState().set({ sel: null });
    notify('Picture deleted');
  } else {
    // keep the picture selected after the page is read again
    const c = img.corners;
    let at: Pt = [(c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2];
    if (action.kind === 'transform') {
      const t = action.tp;
      at = [t[0] * at[0] + t[2] * at[1] + t[4], t[1] * at[0] + t[3] * at[1] + t[5]];
    }
    useEc.getState().set({ reselect: { pageIndex, kind: 'image', at } });
    notify(action.kind === 'replace' ? 'Picture replaced' : 'Picture moved');
  }
}

export async function placeImage(pageKey: string, bytes: Uint8Array, png: boolean, matrix: M) {
  const pageIndex = pageIndexOf(pageKey);
  if (pageIndex < 0) return false;
  const ok = await transformDocument('Adding picture', async (doc) => {
    await addImage(doc, pageIndex, bytes, png, matrix);
  });
  if (ok) {
    const at: Pt = [matrix[4] + (matrix[0] + matrix[2]) / 2, matrix[5] + (matrix[1] + matrix[3]) / 2];
    useEc.getState().set({ reselect: { pageIndex, kind: 'image', at } });
    notify('Picture added');
  }
  return ok;
}

export async function placeLink(pageKey: string, rect: [number, number, number, number], target: LinkTarget) {
  const pageIndex = pageIndexOf(pageKey);
  if (pageIndex < 0) return;
  const ok = await transformDocument('Adding link', (doc) => addLink(doc, pageIndex, rect, target));
  if (ok) notify('Link added');
}
