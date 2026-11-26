// The three most common page jobs, reachable from anywhere (All tools, the palette),
// not only from inside the Organise pages screen. The dialog loads on first use.
import { FileOutput, RotateCw, Trash2 } from 'lucide-react';
import type { Feature } from '../api';

const impl = () => import('./run');

const feature: Feature = {
  id: 'page-actions',
  commands: [
    {
      id: 'pages.delete',
      title: 'Delete pages',
      description: 'Remove pages from the document',
      group: 'pages',
      icon: Trash2,
      keywords: 'remove page',
      run: async () => (await impl()).deletePages(),
    },
    {
      id: 'pages.rotate',
      title: 'Rotate pages',
      description: 'Turn pages left, right or upside down',
      group: 'pages',
      icon: RotateCw,
      keywords: 'turn orientation landscape portrait',
      run: async () => (await impl()).rotatePages(),
    },
    {
      id: 'pages.extract',
      title: 'Extract pages',
      description: 'Save some pages as a new PDF',
      group: 'pages',
      icon: FileOutput,
      keywords: 'save pages separate export',
      run: async () => (await impl()).extractPages(),
    },
  ],
};

export default feature;
