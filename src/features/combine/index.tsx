import { FileStack } from 'lucide-react';
import type { Feature } from '../api';
import { Button } from '../app';
import './start.css';

// Metadata only. The dialog and the work behind each command live in ./run.tsx and
// load the first time a command runs.
const impl = () => import('./run');
const run = (id: string) => async () => {
  const cmd = (await impl()).default.commands!.find((c) => c.id === id)!;
  await cmd.run();
};

/** Under the Open buttons on the start sheet: tiny, the combine dialog loads on click. */
function StartLink() {
  return (
    <div className="cb-start">
      <Button variant="quiet" icon={FileStack} onClick={() => void run('combine.files')()}>
        Combine several files into one PDF
      </Button>
    </div>
  );
}

const feature: Feature = {
  id: 'combine',
  emptyState: StartLink,
  commands: [
    {
      id: 'combine.files',
      title: 'Combine files',
      description: 'Merge PDFs and pictures into one document',
      group: 'pages',
      icon: FileStack,
      needsDoc: false,
      keywords: 'merge join append pdf concatenate images',
      run: run('combine.files'),
    },
  ],
};

export default feature;
