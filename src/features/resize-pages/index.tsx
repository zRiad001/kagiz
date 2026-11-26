import { Scaling } from 'lucide-react';
import type { Feature } from '../api';

const feature: Feature = {
  id: 'resize-pages',
  commands: [
    {
      id: 'pages.resize',
      title: 'Change page size',
      description: 'Move the pages onto A4, Letter or another sheet size',
      group: 'pages',
      icon: Scaling,
      keywords: 'resize paper a4 a3 a5 letter legal scale fit',
      run: async () => (await import('./run')).resizePages(),
    },
  ],
};

export default feature;
