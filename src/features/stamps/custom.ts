// Stamps the user made, remembered between sessions (localStorage).
import { create } from 'zustand';
import { fromBase64, readList, toBase64, writeList, type Picture } from './picture';

const KEY = 'kagiz.stamps.custom';

export type Custom =
  | { id: string; kind: 'text'; title: string; color: string; dated?: boolean }
  | { id: string; kind: 'image'; name: string; type: 'png' | 'jpeg'; data: string; width: number; height: number };

const useStore = create<{ list: Custom[] }>(() => ({ list: readList<Custom>(KEY) }));

export const useCustom = () => useStore((s) => s.list);

type New = { kind: 'text'; title: string; color: string; dated?: boolean } | { kind: 'image'; name: string; pic: Picture };

/** Saves a new stamp (newest first). Null when there is no room for it. */
export function addCustom(n: New): Custom | null {
  const id = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const c: Custom =
    n.kind === 'text'
      ? { id, kind: 'text', title: n.title, color: n.color, ...(n.dated ? { dated: true } : {}) }
      : { id, kind: 'image', name: n.name || 'Image', type: n.pic.image.type, data: toBase64(n.pic.image.bytes), width: n.pic.width, height: n.pic.height };
  const list = [c, ...useStore.getState().list];
  if (!writeList(KEY, list)) return null;
  useStore.setState({ list });
  return c;
}

export function removeCustom(id: string) {
  const list = useStore.getState().list.filter((c) => c.id !== id);
  writeList(KEY, list);
  useStore.setState({ list });
}

const pictures = new Map<string, Picture>();

/** The picture of an image stamp (decoded once, the same bytes every time it is placed). */
export function customImage(c: Extract<Custom, { kind: 'image' }>): Picture {
  let p = pictures.get(c.id);
  if (!p) {
    p = { image: { bytes: fromBase64(c.data), type: c.type }, width: c.width, height: c.height };
    pictures.set(c.id, p);
  }
  return p;
}
