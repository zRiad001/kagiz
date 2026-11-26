import { FileType } from 'lucide-react';
import type { Feature } from '../api';

// Metadata only. The dialog and the work behind each command live in ./run.tsx and
// load the first time a command runs.
const impl = () => import('./run');
const run = (id: string) => async () => {
  const cmd = (await impl()).default.commands!.find((c) => c.id === id)!;
  await cmd.run();
};

const feature: Feature = {
  id: 'convert-word',
  commands: [
    {
      id: 'convert-word.export',
      title: 'Export to Word',
      description: 'Save the text as an editable Word document',
      group: 'convert',
      icon: FileType,
      keywords: 'docx word doc convert export editable office',
      run: run('convert-word.export'),
    },
  ],
};

export default feature;
