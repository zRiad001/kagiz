import { MessageSquareText } from 'lucide-react';
import type { Feature } from '../api';

// Metadata only. The dialog and the work behind each command live in ./run.tsx and
// load the first time a command runs.
const impl = () => import('./run');
const run = (id: string) => async () => {
  const cmd = (await impl()).default.commands!.find((c) => c.id === id)!;
  await cmd.run();
};

const feature: Feature = {
  id: 'comment-summary',
  commands: [
    {
      id: 'comment-summary.export',
      title: 'Export comments',
      description: 'Save a list of every comment and markup, page by page',
      group: 'review',
      icon: MessageSquareText,
      keywords: 'summary summarize annotations notes highlights list csv text report',
      run: run('comment-summary.export'),
    },
  ],
};

export default feature;
