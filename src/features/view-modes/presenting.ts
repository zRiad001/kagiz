// Starting and stopping "Present": tiny, loaded at startup so full screen is requested
// within the user's click. The presentation itself (Present.tsx) loads when it starts.
import { state } from '../app';
import { view } from './store';

export async function startPresenting() {
  const s = state();
  if (!s.pages.length || view().presenting) return;
  if (s.tool !== 'select') s.setTool('select');
  view().setPresenting(true);
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
  } catch {
    /* not allowed here: the overlay still covers the window */
  }
}

export function stopPresenting() {
  if (!view().presenting) return;
  view().setPresenting(false);
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}
