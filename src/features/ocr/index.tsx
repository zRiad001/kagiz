import { ScanText, ScrollText } from 'lucide-react';
import { whenActive, type Feature } from '../api';
import { useRun } from './store';

// Metadata only. The dialog and the run load on first use; the tesseract engine, its
// language data and the Noto font only once recognition actually starts.
const feature: Feature = {
  id: 'ocr',
  commands: [
    {
      id: 'ocr.recognize',
      title: 'Recognise text (OCR)',
      description: 'Make scanned pages searchable and selectable',
      group: 'convert',
      icon: ScanText,
      keywords: 'ocr scan scanned searchable recognize character image to text',
      run: async () => (await import('./run')).runOcr(),
    },
    {
      id: 'ocr.showText',
      title: 'Show page text',
      description: 'See the text this PDF really contains, page by page',
      group: 'convert',
      icon: ScrollText,
      keywords: 'text content extract view copy read searchable hidden text layer ocr result',
      run: async () => (await import('./TextViewer')).showPageText(),
    },
  ],
  overlays: [whenActive(() => useRun((s) => s.running), () => import('./run').then((m) => m.StopOverlay))],
};

export default feature;
