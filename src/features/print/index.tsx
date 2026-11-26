import { Printer } from 'lucide-react';
import type { Feature } from '../api';
import type { PrintOptions } from './sheet';

// The print dialog, the sheet layout and the rasteriser load when Print is first used.
const impl = () => import('./command');

// Test hook: print the same sheets to a PDF (desktop test runs only) instead of showing the dialog.
Object.assign((window as unknown as { kagiz: object }).kagiz, {
  printTest: async (o: PrintOptions) => (await impl()).printTest(o),
});

const feature: Feature = {
  id: 'print',
  commands: [
    {
      id: 'print.print',
      title: 'Print',
      description: 'Choose pages and layout, then print',
      group: 'file',
      icon: Printer,
      shortcut: 'Ctrl+P',
      keywords: 'printer paper sheet',
      run: async () => (await impl()).printDocument(),
    },
  ],
};

export default feature;
