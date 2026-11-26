// Replace pages: swap some pages of the open document for pages of another PDF.
import { Replace } from 'lucide-react';
import type { Feature } from '../api';

const feature: Feature = {
  id: 'replace-pages',
  commands: [
    {
      id: 'replace-pages.replace',
      title: 'Replace pages',
      description: 'Swap pages of this document for pages of another PDF',
      group: 'pages',
      icon: Replace,
      keywords: 'swap exchange substitute update pages another file',
      run: async () => (await import('./run')).replacePagesCommand(),
    },
  ],
};

export default feature;
