// Images and stamps on the page: "Add image stamp" (also Ctrl+V with a picture on the
// clipboard) and "Add stamp" (ready-made and custom stamps). Both become image
// annotations of kind 'stamp': movable, resizable, deletable, undoable.
// Only the paste listener is mounted at startup; everything else loads on first use.
import { useEffect } from 'react';
import { ImagePlus, Stamp } from 'lucide-react';
import type { Feature } from '../api';
import { notify, state } from '../app';
import { bindStore } from '../../annot';
import { useStore } from '../../store';

bindStore(useStore);

const run = () => import('./run');

/** Ctrl+V with a picture on the clipboard places it on the page in view. */
function PasteImage() {
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const s = state();
      if (!s.pages.length || s.mode !== 'read' || s.busy) return;
      if (document.querySelector('dialog[open]')) return;
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t?.isContentEditable) return;
      const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.kind === 'file' && i.type.startsWith('image/'));
      const file = item?.getAsFile();
      if (!file) return;
      e.preventDefault();
      void (async () => {
        try {
          const m = await run();
          // it appears selected in the middle of the page: no message needed
          await m.dropPictureInView(await m.loadPicture(new Uint8Array(await file.arrayBuffer())));
        } catch (err) {
          notify((err as Error).message, 'error');
        }
      })();
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);
  return null;
}

const feature: Feature = {
  id: 'stamps',
  commands: [
    {
      id: 'stamps.image',
      title: 'Add image stamp',
      description: 'Put a picture (PNG or JPG) on top of the page as a movable stamp. Ctrl+V pastes one',
      group: 'review',
      icon: ImagePlus,
      shortcut: 'I',
      keywords: 'picture photo logo insert png jpg jpeg paste',
      run: async () => (await run()).addImage(),
    },
    {
      id: 'stamps.open',
      title: 'Add stamp',
      description: 'Approved, Draft, Confidential and other stamps, or your own',
      group: 'review',
      icon: Stamp,
      keywords: 'stamp approved draft confidential final void reviewed rubber',
      run: async () => (await run()).openPalette(),
    },
  ],
  overlays: [PasteImage],
};

export default feature;
