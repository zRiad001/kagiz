// Set page labels: sets the PDF page labels ("i, ii, iii", "A-1", ...) a reader shows instead of plain 1, 2, 3.
import { Hash } from 'lucide-react';
import type { Feature } from '../api';

const feature: Feature = {
  id: 'page-labels',
  commands: [
    {
      id: 'page-labels.number',
      title: 'Set page labels',
      description: 'Change the numbers shown in the page box and thumbnails. Nothing is printed; to print numbers use Add header and footer.',
      group: 'pages',
      icon: Hash,
      keywords: 'page labels numbering roman prefix front matter i ii iii',
      run: async () => (await import('./run')).setPageLabels(),
    },
  ],
};

export default feature;
