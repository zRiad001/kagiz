import { FileDown } from 'lucide-react';
import type { Feature } from '../api';

const feature: Feature = {
  id: 'optimize',
  commands: [
    {
      id: 'optimize.reduce',
      title: 'Reduce file size',
      description: 'Make the file smaller by compressing its images',
      group: 'convert',
      icon: FileDown,
      keywords: 'compress optimise optimize shrink smaller images jpeg',
      run: async () => (await import('./run')).reduceFileSize(),
    },
  ],
};

export default feature;
