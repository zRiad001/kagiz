import { Images } from 'lucide-react';
import type { Feature } from '../api';

// Metadata only. The dialog and the work behind each command live in ./run.tsx and
// load the first time a command runs.
const impl = () => import('./run');
const run = (id: string) => async () => {
  const cmd = (await impl()).default.commands!.find((c) => c.id === id)!;
  await cmd.run();
};

const feature: Feature = {
  id: 'extract-images',
  commands: [
    {
      id: 'extract-images.run',
      title: 'Export all images',
      description: 'Save the pictures inside the pages as separate files',
      group: 'convert',
      icon: Images,
      keywords: 'extract pictures photos images save jpg png embedded',
      run: run('extract-images.run'),
    },
  ],
};

export default feature;
