import { FileCheck2 } from 'lucide-react';
import type { Feature } from '../api';
import { hasDesktop } from '../../platform';

const feature: Feature = {
  id: 'default-app',
  commands: [
    {
      id: 'defaultApp.set',
      title: 'Make Kagiz the default PDF app',
      description: 'Open PDF files with Kagiz when you double-click them',
      group: 'file',
      icon: FileCheck2,
      keywords: 'default program open with associate pdf windows',
      needsDoc: false,
      enabled: () => hasDesktop && /windows/i.test(navigator.userAgent),
      disabledReason: () => (!hasDesktop ? 'Only available in the desktop app' : 'Only available on Windows'),
      run: async () => (await import('./Dialog')).setDefaultApp(),
    },
  ],
};

export default feature;
