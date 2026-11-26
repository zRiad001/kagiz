// Split document: cut the open document into several PDF files.
import { Scissors } from 'lucide-react';
import type { Feature } from '../api';

const feature: Feature = {
  id: 'split',
  commands: [
    {
      id: 'split.document',
      title: 'Split document',
      description: 'Cut the document into several PDF files by page count, ranges or bookmarks',
      group: 'pages',
      icon: Scissors,
      keywords: 'divide separate break up extract files bookmarks',
      run: async () => (await import('./run')).splitDocument(),
    },
  ],
};

export default feature;
