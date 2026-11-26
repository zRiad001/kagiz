// PDF forms: fill fields in place, write the values on save, clear, flatten, and
// move form data in and out as JSON.
//
// At startup only the small field store is loaded. The field scan (pdf.js annotations)
// runs once per source when the renderer is idle; the field layer loads only for a
// document that has fields; the writer, the dialogs and "Prepare a form" on first use.
import { useEffect } from 'react';
import { Eraser, FileDown, FileUp, Highlighter, Layers2, SquarePen } from 'lucide-react';
import { watchFeatureStore, whenActive, whenIdle, type Feature, type PageLayerProps } from '../api';
import { notify, state, useStore } from '../app';
import { docFields, forms, hasAnyField, hasFillable, PREPARE_TOOL, resetForms, scanSource, useForms } from './store';

let announce = true;

const run = () => import('./run');

watchFeatureStore(useForms);

/** Why a form command is greyed out (the tooltip of the disabled row). */
const anyFieldReason = () => (hasAnyField() ? null : 'This document has no form fields');
const fillableReason = () => (hasFillable() ? null : hasAnyField() ? 'This document has no fields you can fill' : 'This document has no form fields');

/** Reads the fields of every source in the document once it is opened (when the renderer is idle). */
function FormWatcher() {
  const pages = useStore((s) => s.pages);
  useEffect(() => {
    const ids = [...new Set(pages.map((p) => p.srcId))];
    if (!ids.length) return;
    let gone = false;
    const cancel = whenIdle(() => {
      void Promise.all(ids.map((id) => scanSource(id))).then(() => {
        if (gone || !announce) return;
        announce = false;
        const n = docFields().filter(({ field }) => field.kind !== 'sig' && !field.readOnly).length;
        if (n) notify(n === 1 ? 'This document has 1 form field to fill' : `This document has ${n} form fields to fill`);
      });
    });
    return () => {
      gone = true;
      cancel();
    };
  }, [pages]);
  return null;
}

/** The field layer exists only on pages that have fields, or while a form is being prepared. */
const useLayerNeeded = ({ page }: PageLayerProps) => {
  const preparing = useStore((s) => s.tool === PREPARE_TOOL);
  const fields = useForms((s) => !!s.forms[page.srcId]?.byPage.get(page.index)?.length);
  return preparing || fields;
};
const usePreparing = () => useStore((s) => s.tool === PREPARE_TOOL);

const feature: Feature = {
  id: 'forms',
  pageLayers: [{ id: 'forms.fields', component: whenActive(useLayerNeeded, () => import('./FormLayer').then((m) => m.FormLayer)) }],
  overlays: [FormWatcher, whenActive(usePreparing, () => import('./Prepare').then((m) => m.PrepareBar))],
  onDocumentChange: () => {
    resetForms();
    announce = true;
  },

  sourceFilter: async (src) => {
    const values = forms().values[src.id];
    if (!values || !Object.keys(values).length) return null;
    return (await run()).bakeValues(src, values);
  },

  commands: [
    {
      id: 'forms.highlight',
      title: 'Highlight form fields',
      description: 'Tint the fields you can fill so they are easy to find',
      // an on/off view setting: a tick item in the Menu's View section, not a tool
      group: 'view',
      hidden: true,
      icon: Highlighter,
      keywords: 'form fields fillable show',
      enabled: hasFillable,
      disabledReason: fillableReason,
      checked: () => forms().highlight,
      run: () => {
        const on = !forms().highlight;
        useForms.setState({ highlight: on });
        notify(on ? 'Form fields highlighted' : 'Form field highlight turned off');
      },
    },
    {
      id: 'forms.clear',
      title: 'Clear form',
      description: 'Empty every field of the form',
      group: 'sign',
      icon: Eraser,
      keywords: 'reset form fields empty',
      enabled: hasFillable,
      disabledReason: fillableReason,
      run: async () => (await run()).clearForm(),
    },
    {
      id: 'forms.flatten',
      title: 'Make form fields part of the page (flatten)',
      description: 'Turn the fields and their values into plain page content',
      group: 'sign',
      icon: Layers2,
      keywords: 'flatten form fields lock bake',
      enabled: hasAnyField,
      disabledReason: anyFieldReason,
      // undoable, so no question first (same as flatten.all); the toast says how to undo
      run: async () => (await run()).flatten(),
    },
    {
      id: 'forms.export',
      title: 'Export form data',
      description: 'Save the field values to a JSON file',
      group: 'sign',
      icon: FileDown,
      keywords: 'form data json values save',
      enabled: hasFillable,
      disabledReason: fillableReason,
      run: async () => (await run()).exportData(),
    },
    {
      id: 'forms.import',
      title: 'Import form data',
      description: 'Fill the fields from a JSON file',
      group: 'sign',
      icon: FileUp,
      keywords: 'form data json values load fill',
      enabled: hasFillable,
      disabledReason: fillableReason,
      run: async () => (await run()).importData(),
    },
    {
      id: 'forms.prepare',
      title: 'Prepare a form',
      description: 'Draw text fields, check boxes, dropdowns and signature boxes',
      group: 'sign',
      icon: SquarePen,
      keywords: 'create form add field fillable',
      run: () => state().setTool(PREPARE_TOOL),
    },
  ],
};

export default feature;
