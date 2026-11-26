import { Droplets } from 'lucide-react';
import type { Feature } from '../api';

// The dialog, the preview and the drawing code (with the Noto font) load on first use.
const feature: Feature = {
  id: 'watermark',
  commands: [
    {
      id: 'watermark.add',
      title: 'Add watermark',
      description: 'Print text or a picture on the pages, in front of or behind the content',
      group: 'edit',
      icon: Droplets,
      keywords: 'stamp draft confidential logo overlay',
      run: async () => (await import('./run')).addWatermark(),
    },
  ],
};

export default feature;
