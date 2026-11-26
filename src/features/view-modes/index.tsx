import { Expand, Moon, Presentation as PresentIcon, RotateCcw, RotateCw } from 'lucide-react';
import { notifyFeatureState, watchFeatureStore, whenActive, type Command, type Feature } from '../api';
import { notify } from '../app';
import { startPresenting } from './presenting';
import { LAYOUTS, useView, view } from './store';

// The presentation overlay (and its listeners) loads the first time "Present" starts.
const Presentation = whenActive(
  () => useView((s) => s.presenting),
  () => import('./Present').then((m) => m.Presentation),
);

// `checked` of Night mode and Full screen: tell the shell when they change (no polling)
watchFeatureStore(useView);
document.addEventListener('fullscreenchange', notifyFeatureState);

async function toggleFullScreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    notify('Full screen is not available here.', 'error');
  }
}

const layoutCommands: Command[] = LAYOUTS.map((l) => ({
  id: `view.layout.${l.id}`,
  title: `Page layout: ${l.short.toLowerCase()}`,
  group: 'view',
  keywords: 'page display view mode spread facing book continuous',
  // the layout switch in the status bar is the everyday way; these serve the palette
  hidden: true,
  run: () => view().setLayout(l.id),
}));

const feature: Feature = {
  id: 'view-modes',
  commands: [
    ...layoutCommands,
    {
      id: 'view.fullscreen',
      title: 'Full screen',
      group: 'view',
      icon: Expand,
      shortcut: 'F11',
      needsDoc: false,
      checked: () => !!document.fullscreenElement,
      run: toggleFullScreen,
    },
    {
      id: 'view.present',
      title: 'Present',
      description: 'Show one page at a time on the whole screen',
      group: 'view',
      icon: PresentIcon,
      shortcut: 'Ctrl+L',
      keywords: 'presentation slideshow full screen mode',
      run: startPresenting,
    },
    {
      id: 'view.night',
      title: 'Night mode',
      description: 'Dark pages with light text, on screen only',
      group: 'view',
      icon: Moon,
      keywords: 'dark invert colours colors reading',
      needsDoc: false,
      checked: () => view().night,
      run: () => {
        view().toggleNight();
        notify(view().night ? 'Night mode on' : 'Night mode off');
      },
    },
    {
      id: 'view.rotateCw',
      title: 'Rotate view clockwise',
      description: 'Turns the pages on screen only; the file is not changed',
      group: 'view',
      hidden: true,
      icon: RotateCw,
      keywords: 'turn',
      run: () => view().rotateView(90),
    },
    {
      id: 'view.rotateCcw',
      title: 'Rotate view counter-clockwise',
      description: 'Turns the pages on screen only; the file is not changed',
      group: 'view',
      hidden: true,
      icon: RotateCcw,
      keywords: 'turn anticlockwise',
      run: () => view().rotateView(-90),
    },
  ],
  overlays: [Presentation],
  onDocumentChange: () => view().resetRotation(),
};

export default feature;
