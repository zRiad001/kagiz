import { EyeOff, FileText } from 'lucide-react';
import type { Feature } from '../api';

const impl = () => import('./run');

const feature: Feature = {
  id: 'properties',
  commands: [
    {
      id: 'file.properties',
      title: 'Document properties',
      description: 'Edit the title, author and keywords and see facts about the file',
      group: 'file',
      icon: FileText,
      shortcut: 'Ctrl+D',
      keywords: 'metadata title author info fonts version',
      run: async () => (await impl()).showProperties(),
    },
    {
      id: 'protect.hidden',
      title: 'Remove hidden information',
      description: 'Clear metadata, scripts, thumbnails and attached files before sharing',
      group: 'protect',
      icon: EyeOff,
      keywords: 'sanitize metadata privacy scrub javascript attachments xmp',
      run: async () => (await impl()).removeHidden(),
    },
  ],
};

export default feature;
