// The small always-loaded part of the zoom tools: state, the M key, and where the
// pointer is (so the lens opens in the right place at once). The lens itself and the
// zoom-to-area layer load the first time they are used.
import { useEffect } from 'react';
import { create } from 'zustand';
import { allCommands } from '../api';
import { useStore } from '../app';

export const ZOOM_TOOL = 'zoom.area';

/** held: M is down right now; sticky: switched on from the command palette */
export const useLoupe = create<{ held: boolean; sticky: boolean }>(() => ({ held: false, sticky: false }));

/** Last known pointer position (window coordinates), tracked while a document is open. */
export const pointer: { at: { x: number; y: number } | null } = { at: null };

const typing = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || !!(t as HTMLElement | null)?.isContentEditable;

/** Always mounted, renders nothing. Its listeners exist only while a document is open. */
export function LoupeKeys() {
  const hasDoc = useStore((s) => s.pages.length > 0);

  // hold M: shows the loupe while the key is down (unless something else uses M)
  useEffect(() => {
    if (!hasDoc) return;
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && useLoupe.getState().sticky) {
        useLoupe.setState({ sticky: false });
        return;
      }
      if (e.key.toLowerCase() !== 'm' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (typing(e.target) || document.querySelector('dialog[open]')) return;
      if (useStore.getState().mode !== 'read' || allCommands().some((c) => c.shortcut === 'M')) return;
      e.preventDefault();
      if (!useLoupe.getState().held) useLoupe.setState({ held: true });
    };
    const up = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'm') useLoupe.setState({ held: false });
    };
    const blur = () => useLoupe.setState({ held: false });
    // the pointer position is always known, so the lens appears in the right place at once
    const move = (e: PointerEvent) => {
      pointer.at = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    window.addEventListener('pointermove', move, { passive: true });
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
      window.removeEventListener('pointermove', move);
    };
  }, [hasDoc]);

  return null;
}
