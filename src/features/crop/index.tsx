import { Crop } from 'lucide-react';
import type { Feature } from '../api';

// Metadata only. The dialog and the work behind each command live in ./run.tsx and
// load the first time a command runs.
const impl = () => import('./run');
const run = (id: string) => async () => {
  const cmd = (await impl()).default.commands!.find((c) => c.id === id)!;
  await cmd.run();
};

const feature: Feature = {
  id: 'crop',
  commands: [
    {
      id: 'pages.crop',
      title: 'Crop pages',
      description: 'Cut the margins off the pages, or let Kagiz find the white margins for you',
      group: 'pages',
      icon: Crop,
      keywords: 'trim margins white space cropbox',
      run: run('pages.crop'),
    },
  ],
};

export default feature;
