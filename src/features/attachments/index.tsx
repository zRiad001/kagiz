import { Paperclip } from 'lucide-react';
import { lazyComponent, watchFeatureStore, type Feature } from '../api';
import { state } from '../app';
import { hasAttachments, pin, resetForNewDocument, useAttachments } from './store';

// At startup only the list store loads (it reads the document's attachments at an idle
// moment). The panel loads when its tab is first opened, the file operations on use.
watchFeatureStore(useAttachments);

const feature: Feature = {
  id: 'attachments',
  sidePanels: [
    {
      id: 'attachments',
      title: 'Attachments',
      icon: Paperclip,
      order: 40,
      width: 272,
      // the tab is there when the document carries files, or after the user asked for it
      visible: hasAttachments,
      component: lazyComponent(() => import('./Panel').then((m) => m.AttachmentsPanel)),
    },
  ],
  commands: [
    {
      id: 'attachments.add',
      title: 'Attach a file',
      description: 'Embed any file inside the document, like an email attachment',
      group: 'edit',
      icon: Paperclip,
      keywords: 'embed attachment file add',
      run: async () => {
        if (!(await (await import('./ops')).attachFiles())) return;
        pin();
        state().setSidebar('attachments');
      },
    },
    {
      id: 'attachments.show',
      title: 'Show attachments',
      description: 'See, save or remove the files embedded in the document',
      group: 'edit',
      hidden: true,
      icon: Paperclip,
      keywords: 'embedded files attachments',
      run: () => {
        pin();
        state().setSidebar('attachments');
      },
    },
  ],
  onDocumentChange: resetForNewDocument,
};

export default feature;
