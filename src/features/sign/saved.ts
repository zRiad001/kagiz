// Signatures and initials the user made, remembered between sessions as PNG data.
import { create } from 'zustand';
import { fromBase64, readList, toBase64, writeList, type Picture } from '../stamps/picture';

const KEY = 'kagiz.signatures';

export type SigKind = 'signature' | 'initials';

export interface Saved {
  id: string;
  kind: SigKind;
  /** base64 PNG */
  data: string;
  width: number;
  height: number;
}

const useSaved = create<{ list: Saved[] }>(() => ({ list: readList<Saved>(KEY) }));

export const useSavedList = () => useSaved((s) => s.list);

/** Remembers a signature (newest first, at most 8 of each kind). False when there is no room. */
export function saveSignature(kind: SigKind, pic: Picture): Saved | null {
  const s: Saved = { id: `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, kind, data: toBase64(pic.image.bytes), width: pic.width, height: pic.height };
  const all = [s, ...useSaved.getState().list];
  const list = all.filter((x, i) => x.kind !== kind || all.slice(0, i).filter((y) => y.kind === kind).length < 8);
  if (!writeList(KEY, list)) return null;
  useSaved.setState({ list });
  return s;
}

export function removeSignature(id: string) {
  const list = useSaved.getState().list.filter((x) => x.id !== id);
  writeList(KEY, list);
  useSaved.setState({ list });
}

const pictures = new Map<string, Picture>();

export function savedPicture(s: Saved): Picture {
  let p = pictures.get(s.id);
  if (!p) {
    p = { image: { bytes: fromBase64(s.data), type: 'png' }, width: s.width, height: s.height };
    pictures.set(s.id, p);
  }
  return p;
}
