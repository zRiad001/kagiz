import { FilePlus, ImagePlus } from 'lucide-react';
import type { Feature } from '../api';

const impl = () => import('./run');

const feature: Feature = {
  id: 'page-insert',
  commands: [
    {
      id: 'page-insert.blank',
      title: 'Insert blank page',
      description: 'Add empty pages of any size before or after a page',
      group: 'pages',
      icon: FilePlus,
      keywords: 'empty new add page',
      run: async () => (await impl()).insertBlankCommand(),
    },
    {
      id: 'page-insert.images',
      title: 'Insert images as pages',
      description: 'Turn PNG or JPG pictures into pages of this document',
      group: 'pages',
      icon: ImagePlus,
      keywords: 'photo picture png jpg jpeg scan add',
      run: async () => (await impl()).insertImagesCommand(),
    },
  ],
};

export default feature;
