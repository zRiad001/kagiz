// Read aloud: speaks the text of the current page with the system's voices, then
// carries on with the following pages, keeping the view on the page being read.
// Only the status store loads at startup; reading and the bar load on first use.
import { Volume2 } from 'lucide-react';
import { watchFeatureStore, whenActive, type Feature } from '../api';
import { stopReading, useReader } from './store';

export { stopReading };

export async function startReading() {
  (await import('./reader')).startReading();
}

watchFeatureStore(useReader);

const feature: Feature = {
  id: 'read-aloud',
  commands: [
    {
      id: 'view.readAloud',
      title: 'Read aloud',
      description: 'Read the text from this page on with the computer’s voice',
      group: 'view',
      icon: Volume2,
      shortcut: 'Ctrl+Shift+Y',
      keywords: 'speech speak voice text to speech tts listen',
      checked: () => useReader.getState().status !== 'off',
      run: () => (useReader.getState().status === 'off' ? startReading() : stopReading()),
    },
  ],
  overlays: [
    whenActive(
      () => useReader((s) => s.status !== 'off'),
      () => import('./reader').then((m) => m.ReaderBar),
    ),
  ],
  onDocumentChange: stopReading,
};

export default feature;
