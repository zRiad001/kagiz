import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { GROUPS, useFeatures } from '../features/api';
import { useStore } from '../store';
import { commandEnabled, runCommand } from './Sidebar';

/** ids of the commands run from the palette, most recent first (this session) */
const recent: string[] = [];

/** Ctrl+K: type a few letters, press Enter, run any command. */
export function Palette() {
  const open = useStore((s) => s.paletteOpen);
  const hasDoc = useStore((s) => s.pages.length > 0);
  const feats = useFeatures((s) => s.features);
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const items = useMemo(() => {
    const groupTitle = Object.fromEntries(GROUPS.map((g) => [g.id, g.title]));
    const all = feats.flatMap((f) => f.commands ?? []);
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const found = all.filter((c) => {
      const hay = `${c.title} ${c.keywords ?? ''} ${groupTitle[c.group]}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    // With nothing typed: what was used last, then everything that can be used now.
    if (!words.length) {
      const at = (c: (typeof all)[number]) => {
        const r = recent.indexOf(c.id);
        return r >= 0 ? r : recent.length + (c.hidden ? 1 : 0);
      };
      found.sort((a, b) => at(a) - at(b));
    }
    return found.map((c) => ({ c, group: groupTitle[c.group] }));
    // `open` is here so the order is fresh each time the palette opens
  }, [feats, q, open]);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (open && !el.open) {
      setQ('');
      setAt(0);
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => setAt(0), [q]);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const close = () => useStore.getState().setPalette(false);
  const run = (i: number) => {
    const it = items[i];
    if (!it || !commandEnabled(it.c, hasDoc)) return;
    close();
    const was = recent.indexOf(it.c.id);
    if (was >= 0) recent.splice(was, 1);
    recent.unshift(it.c.id);
    runCommand(it.c);
  };

  return (
    <dialog
      ref={dialog}
      className="palette"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      {open && (
        <>
          <label className="palette-input">
            <Search size={17} aria-hidden />
            <input
              autoFocus
              value={q}
              placeholder="Search tools and commands"
              aria-label="Search tools and commands"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setAt((i) => Math.min(items.length - 1, i + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setAt((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  run(at);
                }
              }}
            />
          </label>
          <div className="palette-list" ref={list} role="listbox">
            {items.map(({ c, group }, i) => {
              const Icon = c.icon;
              return (
                <button
                  key={c.id}
                  role="option"
                  aria-selected={i === at}
                  className="cmd"
                  disabled={!commandEnabled(c, hasDoc)}
                  onMouseMove={() => setAt(i)}
                  onClick={() => run(i)}
                >
                  <span className="tool-icon">{Icon && <Icon size={16} aria-hidden />}</span>
                  <span className="cmd-title">{c.title}</span>
                  <span className="cmd-group">{group}</span>
                  {c.shortcut && <kbd>{c.shortcut}</kbd>}
                </button>
              );
            })}
            {!items.length && <p className="tools-empty">Nothing matches “{q}”.</p>}
          </div>
        </>
      )}
    </dialog>
  );
}
