import { useEffect, useRef } from 'react';
import { ChevronDown, EyeOff, ScanSearch, SquareDashed, TextSelect, Trash2 } from 'lucide-react';
import { Button, IconButton, notify, openDialog, state, useStore } from '../app';
import { applyRedactions, type ApplyOptions } from './apply';
import { ApplyDialog } from './ApplyDialog';
import { FindDialog } from './FindDialog';
import { ModeHint } from './ModeHint';
import { AREA, isRedactTool, liveMarks, setRedactTool, TEXT, useRedact, type RedactTool } from './store';
import type { Match } from './textFind';
import './modebar.css';
import './redact.css';

export { liveMarks, setRedactTool };

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export async function findAndMark() {
  const matches = await openDialog<Match[]>((close) => <FindDialog close={close} />);
  if (!matches?.length) return;
  const added = useRedact.getState().add(matches.flatMap((m) => m.rects.map((rect) => ({ pageKey: m.pageKey, rect, label: m.text }))));
  useRedact.getState().select(null);
  const pages = new Set(matches.map((m) => m.pageKey)).size;
  notify(added ? `Marked ${plural(matches.length, 'match', 'matches')} on ${plural(pages, 'page', 'pages')}` : 'Those matches were already marked');
  const first = matches[0];
  state().goTo(first.pageIndex);
}

export async function applyNow() {
  const marks = liveMarks();
  if (!marks.length) {
    notify('Nothing is marked yet. Mark an area or some text first.', 'error');
    return;
  }
  const s = state();
  const keys = new Set(marks.map((m) => m.pageKey));
  const pages = s.pages.map((p, i) => (keys.has(p.key) ? i : -1)).filter((i) => i >= 0);
  const opts = await openDialog<ApplyOptions>((close) => <ApplyDialog marks={marks.length} pages={pages} close={close} />);
  if (!opts) return;
  const ok = await applyRedactions(marks, opts);
  if (!ok) return;
  useRedact.getState().clear();
  useRedact.getState().setListOpen(false);
  state().setTool('select');
  notify(`Applied redactions on ${plural(pages.length, 'page', 'pages')}`);
}

function MarkList() {
  const pages = useStore((s) => s.pages);
  const sel = useRedact((s) => s.sel);
  useRedact((s) => s.marks);
  const marks = liveMarks();
  const index = new Map(pages.map((p, i) => [p.key, i]));
  const groups: { page: number; items: typeof marks }[] = [];
  for (const m of marks) {
    const page = index.get(m.pageKey)!;
    const g = groups[groups.length - 1];
    if (g && g.page === page) g.items.push(m);
    else groups.push({ page, items: [m] });
  }
  const st = useRedact.getState();

  return (
    <div className="mode-pop" role="dialog" aria-label="Marked for redaction">
      {marks.length ? (
        <div className="mode-pop-list">
          {groups.map((g) => (
            <div key={g.page}>
              <div className="mode-pop-head">
                Page {g.page + 1} · {plural(g.items.length, 'mark', 'marks')}
              </div>
              {g.items.map((m) => (
                <div key={m.id} className={`mode-row${sel === m.id ? ' is-sel' : ''}`}>
                  <button
                    type="button"
                    className="mode-row-main"
                    onClick={() => {
                      st.select(m.id);
                      state().goTo(g.page);
                    }}
                  >
                    <span className="mode-row-text">{m.label === 'Area' ? 'Marked area' : m.label}</span>
                  </button>
                  <IconButton icon={Trash2} label="Remove this mark" small onClick={() => st.remove(m.id)} />
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <p className="mode-pop-empty">Nothing is marked yet. Drag over the page with Mark area, select text with Mark text, or use Find and mark.</p>
      )}
      <div className="mode-pop-foot">
        <span className="grow" />
        <Button variant="quiet" className="btn-danger" disabled={!marks.length} onClick={() => st.clear()}>
          Clear all marks
        </Button>
      </div>
    </div>
  );
}

const HINT: Record<RedactTool, string> = {
  'redact.area': 'Drag over the page to mark an area.',
  'redact.text': 'Select text to mark it.',
};

export function RedactBar() {
  const tool = useStore((s) => s.tool);
  const mode = useStore((s) => s.mode);
  const hasDoc = useStore((s) => s.pages.length > 0);
  const pages = useStore((s) => s.pages);
  const open = useRedact((s) => s.listOpen);
  useRedact((s) => s.marks);
  const sel = useRedact((s) => s.sel);
  const anchor = useRef<HTMLSpanElement>(null);
  const active = isRedactTool(tool);

  // Redaction works on the reading view only.
  useEffect(() => {
    if (active && (mode !== 'read' || !hasDoc)) state().setTool('select');
  }, [active, mode, hasDoc]);

  useEffect(() => {
    if (!active) {
      useRedact.getState().select(null);
      useRedact.getState().setListOpen(false);
    }
  }, [active]);

  // Delete removes the selected mark; Esc closes the list before it leaves the mode.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return;
      const st = useRedact.getState();
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.sel) {
        e.preventDefault();
        st.remove(st.sel);
      } else if (e.key === 'Escape' && st.listOpen) {
        e.preventDefault();
        st.setListOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!anchor.current?.contains(e.target as Node)) useRedact.getState().setListOpen(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);

  if (!active || mode !== 'read' || !hasDoc) return null;

  const marks = liveMarks();
  const pageCount = new Set(marks.map((m) => m.pageKey)).size;
  const selMark = sel ? marks.find((m) => m.id === sel) : undefined;
  void pages;
  const hint = selMark ? 'Press Delete to remove the selected mark.' : HINT[tool as RedactTool];

  return (
    <div className="mode-bar rd-bar" role="toolbar" aria-label="Redact">
      <span className="mode-title" title={hint}>
        <EyeOff size={17} aria-hidden />
        Redact
      </span>
      <span className="sep" aria-hidden />
      <Button variant="quiet" className="mode-tool" icon={SquareDashed} aria-pressed={tool === AREA} onClick={() => setRedactTool(AREA)}>
        Mark area
      </Button>
      <Button variant="quiet" className="mode-tool" icon={TextSelect} aria-pressed={tool === TEXT} onClick={() => setRedactTool(TEXT)}>
        Mark text
      </Button>
      <Button variant="quiet" icon={ScanSearch} onClick={() => void findAndMark()}>
        Find and mark…
      </Button>
      <ModeHint text={hint} />
      <span className="mode-anchor" ref={anchor}>
        <Button
          variant="quiet"
          className="mode-count"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => useRedact.getState().setListOpen(!open)}
          title="Show the list of marks"
        >
          <span className="count-n">{marks.length ? `${plural(marks.length, 'mark', 'marks')} on ${plural(pageCount, 'page', 'pages')}` : 'No marks'}</span>
          <ChevronDown size={15} aria-hidden />
        </Button>
        {open && <MarkList />}
      </span>
      <Button variant="primary" disabled={!marks.length} onClick={() => void applyNow()}>
        Apply redactions
      </Button>
      <span className="sep" aria-hidden />
      <Button variant="quiet" onClick={() => state().setTool('select')} title="Done (Esc)">
        Done
      </Button>
    </div>
  );
}
