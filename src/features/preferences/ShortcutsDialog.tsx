import { useMemo, useState } from 'react';
import { GROUPS, allCommands } from '../api';
import { Dialog, TextInput } from '../app';
import { inTabs } from '../../platform';
import './preferences.css';

interface Row {
  title: string;
  keys: string;
}

interface Section {
  id: string;
  title: string;
  rows: Row[];
}

/** Keys the app handles itself (not registered as commands). Labels follow the tool names in the dock. */
const TOOL_KEYS: Row[] = [
  { keys: 'V', title: 'Select and move' },
  { keys: 'H', title: 'Highlight text' },
  { keys: 'U', title: 'Underline text' },
  { keys: 'S', title: 'Strike through text' },
  { keys: 'T', title: 'Text box' },
  { keys: 'N', title: 'Sticky note' },
  { keys: 'P', title: 'Pen' },
  { keys: 'E', title: 'Eraser' },
  { keys: 'R', title: 'Rectangle' },
  { keys: 'O', title: 'Ellipse' },
  { keys: 'L', title: 'Line' },
  { keys: 'A', title: 'Arrow' },
  { keys: 'I', title: 'Add image' },
];

const GENERAL_KEYS: Row[] = [
  { keys: 'Ctrl+K', title: 'Search every command' },
  { keys: 'Esc', title: 'Back to Select and move, or close a dialog' },
  { keys: 'Delete', title: 'Delete the selected mark, or the selected pages when organising' },
  { keys: 'Ctrl+A', title: 'Select all pages when organising' },
  { keys: 'R', title: 'Turn the selected pages clockwise when organising (Shift+R: the other way)' },
];

const MOVE_KEYS: Row[] = [
  { keys: 'Home', title: 'First page' },
  { keys: 'End', title: 'Last page' },
  { keys: 'Left', title: 'Previous page' },
  { keys: 'Right', title: 'Next page' },
  { keys: 'Up', title: 'Scroll up' },
  { keys: 'Down', title: 'Scroll down' },
  { keys: 'Page Up', title: 'Up one screen' },
  { keys: 'Page Down', title: 'Down one screen' },
  { keys: 'Space', title: 'Hand tool while the key is held down' },
];

const TAB_KEYS: Row[] = [
  { keys: 'Ctrl+Tab', title: 'Next tab' },
  { keys: 'Ctrl+Shift+Tab', title: 'Previous tab' },
  { keys: 'Ctrl+T', title: 'New tab' },
  { keys: 'Ctrl+Shift+T', title: 'Reopen the tab you closed last' },
  { keys: 'Alt+1…9', title: 'Go to that tab (Alt+9: the last one)' },
];

const norm = (k: string) => k.toLowerCase();

function build(): Section[] {
  const withKeys = allCommands().filter((c) => c.shortcut);
  const taken = new Set(withKeys.map((c) => norm(c.shortcut!)));
  const out: Section[] = [];
  for (const g of GROUPS) {
    const rows = withKeys
      .filter((c) => c.group === g.id)
      .map((c) => ({ title: c.title, keys: c.shortcut! }))
      .sort((a, b) => a.title.localeCompare(b.title));
    if (rows.length) out.push({ id: g.id, title: g.title, rows });
  }
  const fixed = (id: string, title: string, rows: Row[]) => {
    // a key that is a command (I: Add image, Ctrl+T: New tab) is already listed above
    const left = rows.filter((r) => !taken.has(norm(r.keys)));
    if (left.length) out.push({ id, title, rows: left });
  };
  fixed('tools', 'Tool keys', TOOL_KEYS);
  fixed('move', 'Moving around', MOVE_KEYS);
  fixed('general', 'Everywhere', GENERAL_KEYS);
  if (inTabs) fixed('tabs', 'Tabs', TAB_KEYS);
  return out;
}

/** 'Ctrl+Shift+S' -> ['Ctrl', 'Shift', 'S']; 'Ctrl++' keeps the plus sign as the last key. */
function parts(keys: string): string[] {
  if (keys.endsWith('++')) return [...keys.slice(0, -2).split('+'), '+'];
  return keys.split('+');
}

export function ShortcutsDialog({ close }: { close: () => void }) {
  const [q, setQ] = useState('');
  const sections = useMemo(build, []);

  const needle = q.trim().toLowerCase();
  const shown = sections
    .map((s) => ({
      ...s,
      rows: needle
        ? s.rows.filter((r) => `${r.title} ${r.keys} ${s.title}`.toLowerCase().includes(needle))
        : s.rows,
    }))
    .filter((s) => s.rows.length);

  return (
    <Dialog title="Keyboard shortcuts" onClose={close} width={560}>
      <div className="keys-ref">
        <TextInput value={q} onChange={setQ} placeholder="Filter by name or key, for example zoom or Ctrl+S" autoFocus />
        <div className="keys-list" tabIndex={0} role="region" aria-label="Shortcuts">
          {shown.map((s) => (
            <section key={s.id} className="keys-section" aria-label={s.title}>
              <h3 className="group-title">{s.title}</h3>
              <ul>
                {s.rows.map((r) => (
                  <li key={`${r.keys}:${r.title}`}>
                    <span className="keys-name">{r.title}</span>
                    <span className="keys">
                      {parts(r.keys).map((k, i) => (
                        <kbd key={i}>{k}</kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {!shown.length && <p className="side-empty">No shortcut matches that. Try part of a command name, or a key such as Ctrl+S.</p>}
        </div>
      </div>
    </Dialog>
  );
}
