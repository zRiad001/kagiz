// Hand tool: drag moves the page instead of selecting text. The panning itself lives
// in the viewer (it also serves Space held down and the middle mouse button).
// The pill loads the first time the tool is switched on.
import { Hand } from 'lucide-react';
import { whenActive, type Feature } from '../api';
import { state, useStore } from '../app';
import { HAND } from './tool';

export { HAND };

const useHand = () => useStore((s) => s.tool === HAND);

const feature: Feature = {
  id: 'hand-tool',
  commands: [
    {
      id: 'view.hand',
      title: 'Hand tool',
      description: 'Drag to move the page. Hold Space or the middle mouse button for a moment of it',
      group: 'view',
      hidden: true,
      icon: Hand,
      keywords: 'pan scroll move grab',
      run: () => {
        const s = state();
        if (s.mode !== 'read') s.setMode('read');
        s.setTool(s.tool === HAND ? 'select' : HAND);
      },
    },
  ],
  overlays: [whenActive(useHand, () => import('./Pill').then((m) => m.HandPill))],
};

export default feature;
