// The page strip's right-click menu and keys live in src/ui/ThumbRail.tsx; this
// feature offers the same page actions in the command palette, for the page in view
// (or the pages selected in the strip).
import { CopyPlus, FilePlus } from 'lucide-react';
import type { Feature } from '../api';
import { duplicatePages, insertBlankAfter, targetKeys } from './actions';
import './page-strip.css';

const feature: Feature = {
  id: 'page-strip-menu',
  commands: [
    {
      id: 'page-strip-menu.duplicate',
      title: 'Duplicate page',
      description: 'Put a copy of the page in view (or the selected pages) right after it',
      group: 'pages',
      icon: CopyPlus,
      keywords: 'copy clone repeat page',
      hidden: true,
      run: () => duplicatePages(targetKeys()),
    },
    {
      id: 'page-strip-menu.blankAfter',
      title: 'Insert blank page after this one',
      description: 'Add an empty page of the same size after the page in view',
      group: 'pages',
      icon: FilePlus,
      keywords: 'empty new page add',
      hidden: true,
      run: () => {
        const k = targetKeys();
        if (k.length) void insertBlankAfter(k[k.length - 1]);
      },
    },
  ],
};

export default feature;
