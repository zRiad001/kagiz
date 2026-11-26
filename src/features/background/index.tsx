import { PaintBucket } from 'lucide-react';
import type { Feature } from '../api';

// Metadata only. The dialog and the work behind each command live in ./run.tsx and
// load the first time a command runs.
const impl = () => import('./run');
const run = (id: string) => async () => {
  const cmd = (await impl()).default.commands!.find((c) => c.id === id)!;
  await cmd.run();
};

const feature: Feature = {
  id: 'background',
  commands: [
    {
      id: 'background.add',
      title: 'Add background',
      description: 'Put a colour or a picture behind the content of the pages',
      group: 'edit',
      icon: PaintBucket,
      keywords: 'colour color paper image behind',
      run: run('background.add'),
    },
  ],
};

export default feature;
