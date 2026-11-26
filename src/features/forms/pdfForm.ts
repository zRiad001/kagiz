// Writing form values into a file with pdf-lib.
import {
  PDFCheckBox,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFTextField,
  type PDFDocument,
  type PDFDict,
  type PDFField,
  type PDFObject,
  type PDFForm,
  type PDFFont,
} from '@cantoo/pdf-lib';
import { embedUnicodeFont } from '../../engine/fonts';
import { autoFontPt, textInset, type Val } from './store';

/** Noto Sans, subset to the glyphs the fields use (the shared, subset-safe embedding). */
const embedNoto = (doc: PDFDocument): Promise<PDFFont> => embedUnicodeFont(doc);

/**
 * Regenerates the look of every changed field. Helvetica covers Latin text only, so a
 * field whose value has other letters (ə, ş, Cyrillic...) is drawn with Noto Sans.
 */
export async function refreshAppearances(doc: PDFDocument) {
  const form = doc.getForm();
  let noto: PDFFont | null = null;
  for (const f of form.getFields()) {
    if (!f.needsAppearancesUpdate()) continue;
    const font = latinOnly(f) ? form.getDefaultFont() : (noto ??= await embedNoto(doc));
    if (f instanceof PDFTextField || f instanceof PDFDropdown) capAutoSize(f, font);
    try {
      f.defaultUpdateAppearances(font);
    } catch {
      noto ??= await embedNoto(doc);
      f.defaultUpdateAppearances(noto);
    }
  }
}

const TF = /(-?\d*\.?\d+)\s+Tf/;

/**
 * pdf-lib draws an "automatic size" (0 Tf) single-line value as large as the box
 * allows, about 24 pt in an ordinary field. Give it the size the form layer shows
 * instead (autoFontPt, shrunk to fit the width). The caller restores the original /DA
 * afterwards, so the field stays automatic in the file.
 */
function capAutoSize(f: PDFTextField | PDFDropdown, font: PDFFont) {
  try {
    if (f instanceof PDFTextField && (f.isMultiline() || f.isCombed())) return;
    const value = f instanceof PDFTextField ? (f.getText() ?? '') : (f.getSelected()[0] ?? '');
    const widget = f.acroField.getWidgets()[0];
    if (!widget) return;
    const da = widget.getDefaultAppearance() ?? f.acroField.getDefaultAppearance() ?? '';
    const m = da.match(TF);
    if (!m || parseFloat(m[1]) > 0) return;
    const r = widget.getRectangle();
    const turned = (((widget.getAppearanceCharacteristics()?.getRotation() ?? 0) % 180) + 180) % 180 === 90;
    const h = turned ? r.width : r.height;
    const w = turned ? r.height : r.width;
    const inner = w - 2 * textInset(widget.getBorderStyle()?.getWidth() ?? 0);
    let size = autoFontPt(h);
    const width = font.widthOfTextAtSize(value, size);
    if (width > inner && inner > 0) size = Math.max(4, (size * inner) / width);
    const sized = da.replace(TF, `${Math.round(size * 100) / 100} Tf`);
    for (const w2 of f.acroField.getWidgets()) if (w2.getDefaultAppearance()) w2.setDefaultAppearance(sized);
    if (f.acroField.getDefaultAppearance()) f.acroField.setDefaultAppearance(sized);
  } catch {
    /* leave the size to pdf-lib */
  }
}

function latinOnly(f: PDFField) {
  try {
    if (f instanceof PDFTextField) return isWinAnsi(f.getText() ?? '');
    if (f instanceof PDFDropdown || f instanceof PDFOptionList) return [...f.getSelected(), ...f.getOptions()].every(isWinAnsi);
  } catch {
    /* unreadable value: try the default font */
  }
  return true;
}

// Characters Helvetica (WinAnsi encoding) can draw besides Latin-1.
const CP1252 = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');

export function isWinAnsi(text: string) {
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c === 9 || c === 10 || c === 13 || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || CP1252.has(ch)) continue;
    return false;
  }
  return true;
}

const decode = (o: { decodeText?: () => string; asString?: () => string }) => (o.decodeText ? o.decodeText() : String(o.asString?.() ?? ''));

function setOne(form: PDFForm, field: PDFField, v: Val) {
  const dirty = () => form.markFieldAsDirty(field.ref);
  const text = Array.isArray(v) ? (v[0] ?? '') : v;
  if (field instanceof PDFTextField) {
    const max = field.getMaxLength();
    field.setText(text ? (max !== undefined ? text.slice(0, max) : text) : '');
  } else if (field instanceof PDFCheckBox) {
    if (!text || text === 'Off') {
      field.uncheck();
      return;
    }
    // several widgets may stand for different values; set V and each widget's state directly
    const widgets = field.acroField.getWidgets();
    const on = widgets.map((w) => w.getOnValue()).find((n) => n && decode(n) === text);
    if (!on) {
      field.check();
      return;
    }
    field.acroField.dict.set(PDFName.of('V'), on);
    for (const w of widgets) w.setAppearanceState(w.getOnValue() === on ? on : PDFName.of('Off'));
  } else if (field instanceof PDFRadioGroup) {
    if (!text || text === 'Off') {
      field.clear();
      return;
    }
    const on = field.acroField.getOnValues().find((n) => decode(n) === text);
    if (on) {
      field.acroField.setValue(on);
      dirty();
    } else {
      field.select(text);
    }
  } else if (field instanceof PDFDropdown) {
    if (!text) field.clear();
    else if (field.getOptions().includes(text) || field.isEditable()) field.select(text);
    else {
      // an export value that differs from the shown text: store it as the value directly
      field.acroField.setValues([PDFHexString.fromText(text)]);
      dirty();
    }
  } else if (field instanceof PDFOptionList) {
    const list = (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean);
    if (!list.length) {
      field.clear();
      return;
    }
    const valid = field.getOptions();
    if (list.every((x) => valid.includes(x))) field.select(list);
    else {
      field.acroField.setValues(list.map((x) => PDFHexString.fromText(x)));
      dirty();
    }
  }
}

/**
 * Writes values (field name -> value) into the document and updates appearances.
 * Returns the names that were written and those that were not found or could not be set.
 */
export async function applyValues(doc: PDFDocument, values: Record<string, Val>): Promise<{ done: string[]; failed: string[] }> {
  const form = doc.getForm();
  const byName = new Map(form.getFields().map((f) => [f.getName(), f]));
  const done: string[] = [];
  const failed: string[] = [];
  // pdf-lib writes the font size it picked into each field's /DA, which would turn
  // "auto size" fields into fixed ones; remember the originals and put them back.
  const DA = PDFName.of('DA');
  const kept: { dict: PDFDict; da: PDFObject | undefined }[] = [];
  for (const [name, v] of Object.entries(values)) {
    const field = byName.get(name);
    if (!field) {
      failed.push(name);
      continue;
    }
    try {
      for (const dict of [field.acroField.dict, ...field.acroField.getWidgets().map((w) => w.dict)]) kept.push({ dict, da: dict.get(DA) });
      setOne(form, field, v);
      done.push(name);
    } catch (e) {
      console.warn(`forms: could not set ${name}`, e);
      failed.push(name);
    }
  }
  await refreshAppearances(doc);
  for (const { dict, da } of kept) {
    if (da === undefined) dict.delete(DA);
    else dict.set(DA, da);
  }
  return { done, failed };
}

/** Empties every field that can be edited. */
export async function clearAll(doc: PDFDocument) {
  const values: Record<string, Val> = {};
  for (const f of doc.getForm().getFields()) {
    if (f.isReadOnly()) continue;
    if (f instanceof PDFOptionList) values[f.getName()] = [];
    else if (f instanceof PDFCheckBox || f instanceof PDFRadioGroup) values[f.getName()] = 'Off';
    else if (f instanceof PDFTextField || f instanceof PDFDropdown) values[f.getName()] = '';
  }
  return applyValues(doc, values);
}

export async function flattenForm(doc: PDFDocument) {
  await refreshAppearances(doc);
  const form = doc.getForm();
  form.flatten({ updateFieldAppearances: false });
  // the now empty form dictionary would make readers think there are fields
  doc.catalog.delete(PDFName.of('AcroForm'));
}
