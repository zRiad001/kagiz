// Snapshot: drag a rectangle on a page; that area is drawn at twice the screen
// resolution and copied to the clipboard as a picture. The layer and the pill load
// the first time the tool is switched on (./Snap.tsx).
import { Camera } from 'lucide-react';
import { whenActive, type Feature } from '../api';
import { state, useStore } from '../app';
import { SNAP } from './tool';

export { SNAP };

const snap = () => import('./Snap');
const useSnapping = () => useStore((s) => s.tool === SNAP);

const feature: Feature = {
  id: 'snapshot',
  commands: [
    {
      id: 'snapshot.take',
      title: 'Take a snapshot',
      description: 'Copy an area of a page to the clipboard as a picture',
      group: 'edit',
      hidden: true,
      icon: Camera,
      keywords: 'screenshot capture copy image picture clipboard',
      run: () => {
        const s = state();
        if (s.mode !== 'read') s.setMode('read');
        s.setTool(s.tool === SNAP ? 'select' : SNAP);
      },
    },
  ],
  pageLayers: [{ id: 'snapshot', component: whenActive(useSnapping, () => snap().then((m) => m.SnapLayer)) }],
  overlays: [whenActive(useSnapping, () => snap().then((m) => m.SnapPill))],
};

export default feature;
