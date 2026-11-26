// The one-by-one state, kept apart from run.ts so the always-mounted gates can read it
// without loading the text engine.
import { create } from 'zustand';
import type { FindOptions, Match, Region } from './engine';

export interface StepItem {
  match: Match;
  why?: string;
}

export interface Step {
  o: FindOptions;
  replacement: string;
  pages: number[];
  items: StepItem[];
  cur: number;
  replaced: number;
  skipped: number;
  regions: Region[];
  /** the page list after our own last change: anything else means the user changed the document */
  docPages: unknown;
}

export const useFr = create<{ step: Step | null; set: (p: Partial<{ step: Step | null }>) => void }>((set) => ({
  step: null,
  set: (p) => set(p),
}));
