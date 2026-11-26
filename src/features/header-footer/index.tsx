import { Hash, PanelBottom } from 'lucide-react';
import type { Feature } from '../api';

// Metadata only. The dialog and the work behind each command live in ./run.tsx and
// load the first time a command runs.
const impl = () => import('./run');
const run = (id: string) => async () => {
  const cmd = (await impl()).default.commands!.find((c) => c.id === id)!;
  await cmd.run();
};

const feature: Feature = {
  id: 'header-footer',
  commands: [
    {
      id: 'headerFooter.add',
      title: 'Add header and footer',
      description: 'Put page numbers, the date or a file name at the top or bottom of each page',
      group: 'edit',
      icon: PanelBottom,
      keywords: 'page numbers print numbering footer header date',
      run: run('headerFooter.add'),
    },
    {
      id: 'headerFooter.bates',
      title: 'Add Bates numbering',
      description: 'Number every page with a running serial number, like CASE-000001',
      group: 'edit',
      icon: Hash,
      keywords: 'bates legal serial stamp number',
      run: run('headerFooter.bates'),
    },
  ],
};

export default feature;
