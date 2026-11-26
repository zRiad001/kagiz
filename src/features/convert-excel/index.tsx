import { Sheet } from 'lucide-react';
import type { Feature } from '../api';

// Metadata only. The dialog and the work behind each command live in ./run.tsx and
// load the first time a command runs.
const impl = () => import('./run');
const run = (id: string) => async () => {
  const cmd = (await impl()).default.commands!.find((c) => c.id === id)!;
  await cmd.run();
};

const feature: Feature = {
  id: 'convert-excel',
  commands: [
    {
      id: 'convert-excel.export',
      title: 'Export tables to Excel (CSV)',
      description: 'Save the tables on your pages as a spreadsheet file',
      group: 'convert',
      icon: Sheet,
      keywords: 'excel csv spreadsheet table xls convert export',
      run: run('convert-excel.export'),
    },
  ],
};

export default feature;
