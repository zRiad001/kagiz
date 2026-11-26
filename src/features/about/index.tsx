import { Info } from 'lucide-react';
import type { Feature } from '../api';

const feature: Feature = {
  id: 'about',
  commands: [
    {
      id: 'about.show',
      title: 'About Kagiz',
      description: 'Version and the open-source engines Kagiz builds on',
      group: 'file',
      icon: Info,
      keywords: 'version licence license credits',
      needsDoc: false,
      run: async () => (await import('./Dialog')).showAbout(),
    },
  ],
};

export default feature;
