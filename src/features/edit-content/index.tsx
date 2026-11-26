// Editing the content of pages: text and pictures that are part of the page itself
// (not annotations). New text and pictures are drawn into the page's content stream;
// existing text is taken out of the stream and drawn again. See write.ts.
//
// Only the small store is loaded at startup: the bar, the page layer, the content-stream
// interpreter, the writer and the Noto faces load the first time edit mode is entered.
import { ImagePlus, Link2, PencilLine, Type } from 'lucide-react';
import { whenActive, type Feature } from '../api';
import { state, useStore } from '../app';
import { documentResets, EDIT, IMAGE, isEcTool, LINK, TEXT, useEc, type EcTool } from './store';

const switchTool = async (t: EcTool) => (await import('./Bar')).switchTool(t);
const useEditing = () => useStore((s) => isEcTool(s.tool));

const feature: Feature = {
  id: 'edit-content',
  commands: [
    {
      id: 'edit-content.start',
      title: 'Edit text and images',
      description: 'Change, move or delete the text and pictures of a page',
      group: 'edit',
      icon: PencilLine,
      keywords: 'edit content modify change text image picture photo move delete font paragraph typo correct',
      shortcut: 'Ctrl+Shift+E',
      run: () => (state().tool === EDIT ? state().setTool('select') : void switchTool(EDIT)),
    },
    {
      id: 'edit-content.text',
      title: 'Add text to the page',
      description: 'Type new text straight onto the page',
      group: 'edit',
      icon: Type,
      keywords: 'type write insert text content typewriter',
      run: () => void switchTool(TEXT),
    },
    {
      id: 'edit-content.image',
      title: 'Add image to the page',
      description: 'Place a PNG or JPEG picture on the page',
      group: 'edit',
      icon: ImagePlus,
      keywords: 'insert picture photo logo png jpg jpeg',
      run: () => void switchTool(IMAGE),
    },
    {
      id: 'edit-content.link',
      title: 'Add link',
      description: 'Make an area open a web address or go to another page',
      group: 'edit',
      icon: Link2,
      keywords: 'hyperlink url web address page jump',
      run: () => void switchTool(LINK),
    },
  ],
  pageLayers: [{ id: 'edit-content', component: whenActive(useEditing, () => import('./Layer').then((m) => m.EcLayer)) }],
  overlays: [whenActive(useEditing, () => import('./Bar').then((m) => m.EcBar))],
  onDocumentChange: () => {
    for (const reset of documentResets) reset();
    useEc.getState().set({ draft: null, sel: null, reselect: null });
  },
};

export default feature;
