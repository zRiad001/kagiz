// Zoom to area (drag a rectangle, the view zooms so it fills the window) and the
// loupe (hold M over a page to see it magnified under the pointer).
// At startup only ./store loads (state, the M key); the lens and the area layer load
// the first time they are used.
import { Search, ZoomIn } from 'lucide-react';
import { whenActive, watchFeatureStore, type Feature } from '../api';
import { notify, state, useStore } from '../app';
import { LoupeKeys, useLoupe, ZOOM_TOOL } from './store';

watchFeatureStore(useLoupe);

const useZoomTool = () => useStore((s) => s.tool === ZOOM_TOOL);
const useLoupeOn = () => useLoupe((s) => s.held || s.sticky);

const feature: Feature = {
  id: 'zoom-tools',
  commands: [
    {
      id: 'zoom.area',
      title: 'Zoom to area',
      description: 'Drag a rectangle on the page to fill the window with it',
      group: 'view',
      icon: ZoomIn,
      shortcut: 'Z',
      keywords: 'marquee zoom rectangle magnify enlarge region',
      hidden: true,
      checked: () => state().tool === ZOOM_TOOL,
      run: () => {
        const s = state();
        if (s.tool === ZOOM_TOOL) {
          s.setTool('select');
          return;
        }
        if (s.mode !== 'read') s.setMode('read');
        s.setTool(ZOOM_TOOL);
        notify('Drag over the part of the page you want to see larger. Click zooms in one step, Esc cancels.');
      },
    },
    {
      id: 'zoom.loupe',
      title: 'Loupe',
      description: 'A magnifier that follows the pointer (or hold M over a page)',
      group: 'view',
      icon: Search,
      keywords: 'magnifier magnifying glass loupe enlarge',
      hidden: true,
      checked: () => useLoupe.getState().sticky,
      run: () => {
        const on = !useLoupe.getState().sticky;
        useLoupe.setState({ sticky: on });
        if (on) notify('Loupe on. Move the pointer over a page; Esc turns it off.');
      },
    },
  ],
  pageLayers: [{ id: 'zoom-area', component: whenActive(useZoomTool, () => import('./ZoomArea').then((m) => m.ZoomAreaLayer)) }],
  overlays: [LoupeKeys, whenActive(useLoupeOn, () => import('./Loupe').then((m) => m.Loupe))],
  onDocumentChange: () => useLoupe.setState({ sticky: false, held: false }),
};

export default feature;
