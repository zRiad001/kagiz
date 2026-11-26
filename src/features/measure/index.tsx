import { Ruler } from 'lucide-react';
import { whenActive, watchFeatureStore, type Feature, type PageLayerProps } from '../api';
import { state, useStore } from '../app';
import { isMeasureTool, liveItems, setMeasureTool, useMeasure } from './store';

// Only the small store loads at startup; the bar, the page layer, the calibrate dialog
// and the writer load the first time the measuring mode is entered.
const bar = () => import('./Bar');

watchFeatureStore(useMeasure);

const useMeasuring = () => useStore((s) => isMeasureTool(s.tool));
const useLayerNeeded = ({ page }: PageLayerProps) => {
  const active = useMeasuring();
  const mine = useMeasure((s) => s.items.some((m) => m.pageKey === page.key));
  return active || mine;
};

const feature: Feature = {
  id: 'measure',
  commands: [
    {
      id: 'measure.start',
      title: 'Measure',
      description: 'Measure distances, perimeters and areas on the page, to scale',
      group: 'review',
      icon: Ruler,
      keywords: 'distance length area perimeter scale calibrate dimension ruler',
      run: () => {
        const s = state();
        if (isMeasureTool(s.tool)) {
          s.setTool('select');
          return;
        }
        if (s.mode !== 'read') s.setMode('read');
        setMeasureTool(useMeasure.getState().last);
      },
    },
    {
      id: 'measure.keep',
      title: 'Keep measurements on the page',
      group: 'review',
      hidden: true,
      enabled: () => liveItems().length > 0,
      disabledReason: () => (liveItems().length ? null : 'Measure something first'),
      run: async () => (await bar()).keepOnPage(),
    },
  ],
  pageLayers: [{ id: 'measure', component: whenActive(useLayerNeeded, () => import('./Layer').then((m) => m.MeasureLayer)) }],
  overlays: [whenActive(useMeasuring, () => bar().then((m) => m.MeasureBar))],
  onDocumentChange: () => {
    useMeasure.getState().clear();
    useMeasure.getState().set({ listOpen: false });
  },
};

export default feature;
