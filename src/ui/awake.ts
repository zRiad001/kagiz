// Whether this window is being looked at. A window (or tab) that has been hidden for a
// while gives its page bitmaps back: they are by far the largest thing it holds, and
// they are redrawn in a moment when the user returns.
import { create } from 'zustand';

const SLEEP_AFTER_MS = 20_000;

export const useAwake = create<{ awake: boolean }>(() => ({ awake: true }));

let timer: ReturnType<typeof setTimeout> | undefined;

function onVisibility() {
  clearTimeout(timer);
  if (document.hidden) {
    timer = setTimeout(() => document.hidden && useAwake.setState({ awake: false }), SLEEP_AFTER_MS);
  } else if (!useAwake.getState().awake) {
    useAwake.setState({ awake: true });
  }
}

document.addEventListener('visibilitychange', onVisibility);

/** Gives a canvas's pixel memory back at once instead of waiting for garbage collection. */
export function freeCanvases(holder: Element | null) {
  if (!holder) return;
  for (const c of holder.querySelectorAll('canvas')) {
    c.width = 0;
    c.height = 0;
  }
  holder.replaceChildren();
}
