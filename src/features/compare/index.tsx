import { FileDiff } from 'lucide-react';
import { lazyComponent, watchFeatureStore, type Feature } from '../api';
import { hasCompare, markAsked, useCompare } from './state';

// Only the small state is loaded at startup. The comparison (pdf.js text, `diff`) and
// the side panel load when the user compares or opens the Compare tab.
watchFeatureStore(useCompare);

const feature: Feature = {
  id: 'compare',
  commands: [
    {
      id: 'compare.run',
      title: 'Compare with another PDF',
      description: 'See which words were added and removed, page by page',
      group: 'review',
      icon: FileDiff,
      keywords: 'compare diff difference versions changes',
      run: async () => {
        markAsked();
        return (await import('./store')).compareWith();
      },
    },
  ],
  sidePanels: [
    {
      id: 'compare',
      title: 'Compare',
      icon: FileDiff,
      order: 60,
      width: 320,
      visible: hasCompare,
      component: lazyComponent(() => import('./Panel').then((m) => m.ComparePanel)),
    },
  ],
  onDocumentChange: () => useCompare.setState({ result: null, swapped: false }),
};

export default feature;
