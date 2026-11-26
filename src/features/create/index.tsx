import { ClipboardPaste, FilePlus, FileText } from 'lucide-react';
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

/** Under the Open buttons on the start sheet, quietly. The dialog loads on click. */
function NewBlankLink() {
  return (
    <div className="cr-start">
      <Button variant="quiet" icon={FilePlus} onClick={() => void run('create.blank')()}>
        New blank document
      </Button>
    </div>
  );
}

const feature: Feature = {
  id: 'create',
  emptyState: NewBlankLink,
  commands: [
    {
      id: 'create.blank',
      title: 'New blank document',
      description: 'Start an empty document with the page size and number of pages you choose',
      group: 'file',
      icon: FilePlus,
      keywords: 'new create empty blank page',
      needsDoc: false,
      run: run('create.blank'),
    },
    {
      id: 'create.text',
      title: 'Create PDF from a text file',
      description: 'Turn a .txt file into pages with wrapped lines and margins',
      group: 'file',
      icon: FileText,
      keywords: 'new create txt plain text convert',
      needsDoc: false,
      run: run('create.text'),
    },
    {
      id: 'create.clipboard',
      title: 'Create PDF from clipboard image',
      description: 'Make a one-page PDF from a picture or screenshot you copied',
      group: 'file',
      icon: ClipboardPaste,
      keywords: 'new create paste screenshot picture image',
      needsDoc: false,
      run: run('create.clipboard'),
    },
  ],
};

export default feature;
