import { Image as ImageIcon } from 'lucide-react';
import type { Feature } from '../api';

// Metadata only. The dialog and the work behind each command live in ./run.tsx and
// load the first time a command runs.
const impl = () => import('./run');
const run = (id: string) => async () => {
  const cmd = (await impl()).default.commands!.find((c) => c.id === id)!;
  await cmd.run();
};

const feature: Feature = {
  id: 'export-images',
  commands: [
    {
      id: 'export-images.run',
      title: 'Export pages as images',
      description: 'Save pages as PNG or JPG pictures',
      group: 'convert',
      icon: ImageIcon,
      keywords: 'png jpg jpeg picture image convert save screenshot',
      run: run('export-images.run'),
    },
  ],
};

export default feature;
