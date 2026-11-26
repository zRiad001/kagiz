// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
import { useEffect, useState } from 'react';
import { Sheet } from 'lucide-react';
import type { Feature } from '../api';
import {
  Checkbox,
  Dialog,
  Field,
  Segmented,
  docBaseName,
  notify,
  openDialog,
  pageProxy,
  parsePageRange,
  saveFile,
  state,
  type FileKind,
} from '../app';
import { RangeField, selectedRangeText } from '../watermark/lib';
import { findTables, toCsv, type Table } from './tables';
import './excel.css';

const CSV_KIND: FileKind = { description: 'CSV file for Excel', extensions: ['csv'], mime: 'text/csv' };

interface Options {
  range: string;
  sep: ',' | ';';
  titles: boolean;
}

let last: Options = { range: '', sep: ',', titles: true };

const PREVIEW_ROWS = 8;

function ExcelDialog({ close }: { close: (r?: { opts: Options; tables: Table[] }) => void }) {
  const count = state().pages.length;
  const [range, setRange] = useState(() => selectedRangeText());
  const [sep, setSep] = useState(last.sep);
  const [titles, setTitles] = useState(last.titles);
  const [found, setFound] = useState<{ key: string; tables: Table[] } | null>(null);
  const pages = parsePageRange(range, count);
  const key = pages ? pages.join(',') : '';

  useEffect(() => {
    if (!pages) return;
    let alive = true;
    const t = setTimeout(async () => {
      const tables: Table[] = [];
      for (const i of pages) {
        if (!alive) return;
        tables.push(...(await findTables(await pageProxy(i), i)));
      }
      if (alive) setFound({ key, tables });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const ready = found && found.key === key;
  const tables = ready ? found.tables : [];
  const first = tables[0];
  const onPages = [...new Set(tables.map((t) => t.page + 1))];

  let summary: string;
  if (!pages) summary = '';
  else if (!ready) summary = 'Looking for tables…';
  else if (!tables.length) summary = 'No tables found on these pages.';
  else
    summary = `${tables.length} ${tables.length === 1 ? 'table' : 'tables'} found on ${onPages.length === 1 ? 'page' : 'pages'} ${onPages.join(', ')}.`;

  return (
    <Dialog
      title="Export tables to Excel"
      onClose={() => close()}
      onSubmit={() => close({ opts: { range, sep, titles }, tables })}
      submitLabel="Export tables"
      submitDisabled={!pages || !ready || !tables.length}
      width={560}
    >
      <p className="dialog-text">
        Finds tables set as text in aligned columns and saves them as a CSV file that Excel opens directly. Merged cells, borders
        and formatting are not kept.
      </p>
      <RangeField value={range} onChange={setRange} count={count} />
      <Field label="Separator" hint="Choose semicolon if Excel puts everything in one column (common where the decimal mark is a comma).">
        <Segmented
          label="Separator"
          value={sep}
          onChange={setSep}
          options={[
            { value: ',', label: 'Comma' },
            { value: ';', label: 'Semicolon' },
          ]}
        />
      </Field>
      <Checkbox checked={titles} onChange={setTitles} label="Put a title row before each table" hint="For example: Page 3, table 1" />
      <div className="group">
        <span className="group-title">Preview</span>
        <p className="dialog-text xl-summary" aria-live="polite">
          {summary}
        </p>
        {first && (
          <div className="xl-preview">
            <table>
              <caption>
                Page {first.page + 1}, table 1{first.rows.length > PREVIEW_ROWS ? `, first ${PREVIEW_ROWS} of ${first.rows.length} rows` : ''}
              </caption>
              <tbody>
                {first.rows.slice(0, PREVIEW_ROWS).map((r, i) => (
                  <tr key={i}>
                    {r.map((c, k) => (
                      <td key={k}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {ready && !tables.length && (
          <p className="dialog-text xl-hint">
            Tables are recognised from text in aligned columns. A scanned table needs Recognise text (OCR) first.
          </p>
        )}
      </div>
    </Dialog>
  );
}

const feature: Feature = {
  id: 'convert-excel',
  commands: [
    {
      id: 'convert-excel.export',
      title: 'Export tables to Excel (CSV)',
      description: 'Save the tables on your pages as a spreadsheet file',
      group: 'convert',
      icon: Sheet,
      keywords: 'excel csv spreadsheet table xls convert export',
      run: async () => {
        const res = await openDialog<{ opts: Options; tables: Table[] }>((close) => <ExcelDialog close={close} />);
        if (!res) return;
        last = res.opts;
        // UTF-8 with a byte order mark, so Excel reads letters such as ə and ş correctly.
        const bytes = new TextEncoder().encode(`﻿${toCsv(res.tables, res.opts.sep, res.opts.titles)}`);
        const saved = await saveFile({ suggestedName: `${docBaseName()} - tables.csv`, bytes, kind: CSV_KIND });
        if (saved) notify(`Exported ${res.tables.length} ${res.tables.length === 1 ? 'table' : 'tables'} to Excel`);
      },
    },
  ],
};

export default feature;
