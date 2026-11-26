import { FileText } from 'lucide-react';
import type { Feature } from '../api';

// Metadata only. The dialog and the work behind each command live in ./run.tsx and
// load the first time a command runs.
const impl = () => import('./run');
const run = (id: string) => async () => {
  const cmd = (await impl()).default.commands!.find((c) => c.id === id)!;
  await cmd.run();
};

const feature: Feature = {
  id: 'export-text',
  commands: [
    {
      id: 'export-text.run',
      title: 'Export text',
      description: 'Save the words of the document as a plain text file',
      group: 'convert',
      icon: FileText,
      keywords: 'txt plain text extract copy words convert',
      run: run('export-text.run'),
    },
  ],
};

export default feature;
