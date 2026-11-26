// The always-loaded part of Read aloud: its status, and stopping (needed when another
// document opens). Reading itself and the bar are in reader.tsx, loaded on first use.
import { create } from 'zustand';

export type Status = 'off' | 'loading' | 'playing' | 'paused';

export const useReader = create<{ status: Status; page: number }>(() => ({ status: 'off', page: 0 }));

/** Bumped by every start and stop: a reading loop whose number is stale ends itself. */
export const reading = { session: 0 };

export const synth = () => (typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null);

export function stopReading() {
  reading.session++;
  synth()?.cancel();
  useReader.setState({ status: 'off' });
}

// test handle for scripts/ui-test.mjs (development builds only): lets a test show the bar without speaking
if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__kagizReader = useReader;
