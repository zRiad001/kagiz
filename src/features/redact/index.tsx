import { EyeOff, ScanSearch } from 'lucide-react';
import { whenActive, watchFeatureStore, type Feature, type PageLayerProps } from '../api';
import { state, useStore } from '../app';
import { isRedactTool, liveMarks, setRedactTool, useRedact } from './store';

// Only the small store is loaded at startup; the bar, the page layer, the dialogs and
// the apply engine load the first time the redaction mode is entered.
const bar = () => import('./Bar');

const enter = () => {
  const s = state();
  if (s.mode !== 'read') s.setMode('read');
  setRedactTool(useRedact.getState().last);
};

watchFeatureStore(useRedact);

const useRedacting = () => useStore((s) => isRedactTool(s.tool));
const useLayerNeeded = ({ page }: PageLayerProps) => {
  const active = useRedacting();
  const marked = useRedact((s) => s.marks.some((m) => m.pageKey === page.key));
  return active || marked;
};

const feature: Feature = {
  id: 'redact',
  commands: [
    {
      id: 'redact.start',
      title: 'Redact',
      description: 'Mark text or areas and remove them from the file for good',
      group: 'protect',
      icon: EyeOff,
      keywords: 'redaction black out hide remove censor sanitise sensitive personal data',
      run: () => (isRedactTool(state().tool) ? state().setTool('select') : enter()),
    },
    {
      id: 'redact.find',
      title: 'Find and mark for redaction',
      description: 'Mark every email address, phone number, date or word you choose',
      group: 'protect',
      icon: ScanSearch,
      keywords: 'redact search pattern regular expression email phone',
      run: async () => {
        enter();
        await (await bar()).findAndMark();
      },
    },
    {
      id: 'redact.apply',
      title: 'Apply redactions',
      group: 'protect',
      hidden: true,
      enabled: () => liveMarks().length > 0,
      disabledReason: () => (liveMarks().length ? null : 'Mark something first'),
      run: async () => (await bar()).applyNow(),
    },
  ],
  pageLayers: [{ id: 'redact', component: whenActive(useLayerNeeded, () => import('./Layer').then((m) => m.RedactLayer)) }],
  overlays: [whenActive(useRedacting, () => bar().then((m) => m.RedactBar))],
  onDocumentChange: () => {
    useRedact.getState().clear();
    useRedact.getState().setListOpen(false);
  },
};

export default feature;
