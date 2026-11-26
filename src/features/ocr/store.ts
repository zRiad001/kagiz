import { create } from 'zustand';

/** While recognition runs: shows the Stop control over the busy indicator. */
export const useRun = create<{ running: boolean; stop: (() => void) | null }>(() => ({ running: false, stop: null }));
