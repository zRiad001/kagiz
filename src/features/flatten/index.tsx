import { Layers } from 'lucide-react';
import type { Feature } from '../api';

// Metadata only. The dialog and the work behind each command live in ./run.tsx and
// load the first time a command runs.
const impl = () => import('./run');
const run = (id: string) => async () => {
  const cmd = (await impl()).default.commands!.find((c) => c.id === id)!;
  await cmd.run();
};

const feature: Feature = {
  id: 'flatten',
  commands: [
    {
      id: 'flatten.all',
      title: 'Make annotations and form fields part of the page (flatten)',
      description: 'Make comments, markup and form fields part of the page so they cannot be edited',
      group: 'review',
      icon: Layers,
      keywords: 'bake lock print merge form fields comments markup',
      run: run('flatten.all'),
    },
  ],
};

export default feature;
