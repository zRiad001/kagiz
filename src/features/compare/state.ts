// The small part of the comparison state: what the side tab and the command need at
// startup. The comparison itself (pdf.js text, diff) lives in store.ts / compare.ts and
// loads when the user compares.
import { create } from 'zustand';
import { useFeatures } from '../api';
import type { Comparison } from './compare';

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

interface CompareState {
  result: Comparison | null;
  /** false: the other file is the older version (its words show as removed); true: the reverse */
  swapped: boolean;
  /** the user ran the Compare command in this session: keep the side tab */
  asked: boolean;
}

export const useCompare = create<CompareState>(() => ({ result: null, swapped: false, asked: false }));

/** The side tab shows only while a comparison exists or after the user asked for one. */
export const hasCompare = () => useCompare.getState().asked || !!useCompare.getState().result;

// the side panel list re-reads `visible` when the feature registry changes
useCompare.subscribe((s, prev) => {
  if (s.asked !== prev.asked || !!s.result !== !!prev.result) useFeatures.setState((f) => ({ features: [...f.features] }));
});

export function markAsked() {
  useCompare.setState({ asked: true });
}
