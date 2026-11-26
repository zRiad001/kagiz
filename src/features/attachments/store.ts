// The list of files embedded in the open document. Read with pdf.js from the source
// files the pages come from; only the size is kept, the bytes are fetched again when
// the user saves a file.
import { create } from 'zustand';
import { getSource, useStore } from '../app';
import { useFeatures, whenIdle } from '../api';

// The list is read once per document, at an idle moment after it opened (never on the
// first-paint path); a newer document cancels a pending or running read.
let cancelPending: () => void = () => {};
function scheduleReload() {
  cancelPending();
  cancelPending = whenIdle(() => {
    cancelPending = () => {};
    void reload();
  }, 1500);
}

export interface Attached {
  /** unique across sources */
  id: string;
  srcId: string;
  /** pdf.js identifier of the attachment inside its source */
  key: string;
  name: string;
  description: string;
  /** bytes; null when the file could not be read */
  size: number | null;
}

interface State {
  items: Attached[];
  loading: boolean;
  selected: string | null;
  /** the user opened the panel through a command: keep its tab even when there is nothing attached */
  pinned: boolean;
}

export const useAttachments = create<State>(() => ({ items: [], loading: false, selected: null, pinned: false }));

let seq = 0;

/** Safe display name: no folders, no control characters. */
export const cleanName = (s: string) => s.replace(/[\u0000-\u001f]/g, '').replace(/^.*[\\/]/, '').trim() || 'attachment';

async function readSource(srcId: string): Promise<Attached[]> {
  const pdf = getSource(srcId).pdf;
  const raw = (await pdf.getAttachments()) as unknown;
  if (!raw) return [];
  const entries: [string, { filename?: string; description?: string; content?: Uint8Array | null }][] =
    raw instanceof Map ? [...raw.entries()] : Object.entries(raw as object);
  const out: Attached[] = [];
  for (const [key, a] of entries) {
    let size: number | null = null;
    try {
      const content = a.content ?? (await pdf.getAttachmentContent(key));
      size = content ? content.length : null;
    } catch (e) {
      console.error('attachment could not be read', e);
    }
    out.push({ id: `${srcId}\u0000${key}`, srcId, key, name: cleanName(a.filename ?? key), description: (a.description ?? '').trim(), size });
  }
  return out;
}

/** Reads the attachments of every file the document is made of. */
export async function reload() {
  const mine = ++seq;
  const srcIds = [...new Set(useStore.getState().pages.map((p) => p.srcId))];
  if (!srcIds.length) {
    useAttachments.setState({ items: [], loading: false, selected: null, pinned: false });
    return;
  }
  useAttachments.setState({ loading: true });
  const items: Attached[] = [];
  for (const id of srcIds) {
    try {
      items.push(...(await readSource(id)));
    } catch (e) {
      console.error('attachments could not be listed', e);
    }
  }
  if (mine !== seq) return;
  const had = useAttachments.getState().items.length > 0;
  const sel = useAttachments.getState().selected;
  useAttachments.setState({ items, loading: false, selected: items.some((i) => i.id === sel) ? sel : null });
  // the side-panel tabs ask `visible()` only when they redraw: nudge them when it changes
  if (had !== items.length > 0) useFeatures.setState((s) => ({ features: [...s.features] }));
}

export const hasAttachments = () => useAttachments.getState().items.length > 0 || useAttachments.getState().pinned;

export function pin() {
  if (useAttachments.getState().pinned) return;
  useAttachments.setState({ pinned: true });
  useFeatures.setState((s) => ({ features: [...s.features] }));
}

export function resetForNewDocument() {
  seq++;
  const had = hasAttachments();
  useAttachments.setState({ items: [], loading: false, selected: null, pinned: false });
  if (had) useFeatures.setState((s) => ({ features: [...s.features] }));
  scheduleReload();
}

let signature = '';
useStore.subscribe((s) => {
  const sig = [...new Set(s.pages.map((p) => p.srcId))].join('|');
  if (sig === signature) return;
  signature = sig;
  scheduleReload();
});
