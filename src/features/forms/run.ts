// What the form commands do. Loaded on first use (with the pdf-lib form writer and
// the Unicode font embedding of pdfForm.ts), never at startup.
import { PDFDocument } from '@cantoo/pdf-lib';
import { confirmDialog, docBaseName, notify, pickFiles, saveFile, transformDocument, type FileKind, type Source } from '../app';
import { applyValues, clearAll, flattenForm } from './pdfForm';
import { currentValue, docFields, type Val } from './store';

const JSON_KIND: FileKind = { description: 'Form data', extensions: ['json'], mime: 'application/json' };

/** Every field value as the user sees it now: field name -> value. */
function currentData(): Record<string, Val | boolean> {
  const out: Record<string, Val | boolean> = {};
  for (const { srcId, field } of docFields()) {
    if (field.kind === 'sig') continue;
    const v = currentValue(srcId, field);
    // a check box with a single "on" value reads best as true / false
    out[field.name] = field.kind === 'check' && field.onValues.length <= 1 ? v !== 'Off' : v;
  }
  return out;
}

function fromJson(raw: unknown, onValues: string[], kind: string): Val | null {
  if (raw === null || raw === undefined) return null;
  if (kind === 'check' || kind === 'radio') {
    if (raw === true) return onValues[0] ?? 'Yes';
    if (raw === false || raw === '') return 'Off';
    return String(raw);
  }
  if (kind === 'list') return Array.isArray(raw) ? raw.map(String) : [String(raw)];
  return Array.isArray(raw) ? String(raw[0] ?? '') : String(raw);
}

export async function importData() {
  const [file] = await pickFiles(JSON_KIND, false);
  if (!file) return;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(new TextDecoder().decode(file.bytes));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
  } catch {
    notify(`${file.name} is not form data. Choose a JSON file made with Export form data.`, 'error');
    return;
  }
  const meta = new Map(docFields().map(({ field }) => [field.name, field]));
  const values: Record<string, Val> = {};
  let unknown = 0;
  for (const [name, raw] of Object.entries(data)) {
    const f = meta.get(name);
    if (!f || f.readOnly || f.kind === 'sig') {
      unknown++;
      continue;
    }
    const v = fromJson(raw, f.onValues, f.kind);
    if (v !== null) values[name] = v;
  }
  if (!Object.keys(values).length) {
    notify(`None of the fields in ${file.name} are in this document.`, 'error');
    return;
  }
  let result = { done: [] as string[], failed: [] as string[] };
  const ok = await transformDocument('Importing form data', async (doc) => {
    result = await applyValues(doc, values);
  });
  if (!ok) return;
  const missed = unknown + result.failed.length;
  notify(`Form data imported: ${result.done.length} ${result.done.length === 1 ? 'field' : 'fields'} filled${missed ? `, ${missed} not found` : ''}`);
}

export async function clearForm() {
  const ok = await confirmDialog({
    title: 'Clear form?',
    body: 'Every field you can fill is emptied, including values that were already in the file. You can undo this with Ctrl+Z.',
    action: 'Clear form',
    danger: true,
  });
  if (!ok) return;
  if (await transformDocument('Clearing form', (doc) => clearAll(doc).then(() => undefined))) notify('Form cleared');
}

export async function flatten() {
  if (await transformDocument('Flattening form fields', (doc) => flattenForm(doc))) notify('Form fields are now part of the page. Ctrl+Z undoes this');
}

export async function exportData() {
  const json = JSON.stringify(currentData(), null, 2);
  const written = await saveFile({ suggestedName: `${docBaseName()}-form-data.json`, bytes: new TextEncoder().encode(json), kind: JSON_KIND });
  if (written) notify('Form data exported');
}

/** Writes typed values into one source file (the sourceFilter's work once there is something to write). */
export async function bakeValues(src: Source, values: Record<string, Val>) {
  const doc = await PDFDocument.load(src.bytes, { ignoreEncryption: true });
  await applyValues(doc, values);
  return doc.save({ updateFieldAppearances: false });
}
