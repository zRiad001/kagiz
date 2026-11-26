import { useEffect, useState } from 'react';
import { allCommands, comboOf, useFeatures } from './features/api';
import { useStore, useT } from './store';
import { Dock, TOOL_KEYS } from './ui/Dock';
import { DialogHost, MenuHost } from './ui/kit';
import { PagesGrid } from './ui/PagesGrid';
import { Palette } from './ui/Palette';
import { runCommand, Sidebar } from './ui/Sidebar';
import { StatusBar } from './ui/StatusBar';
import { TopBar } from './ui/TopBar';
import { Viewer } from './ui/Viewer';

const hasFiles = (e: { dataTransfer: DataTransfer | null }) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');

const TEXT_TYPES = new Set(['text', 'search', 'password', 'email', 'url', 'tel']);
const CONTROL_KEYS = new Set(['Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X']);

// Tool ids of features that take over the page; the tool strip is inert while one is active.
const FOREIGN_MODE = /^(redact|measure|edit-content|forms\.prepare|certificates|zoom)(\.|$)/;

// Shortcuts that belong to the text field while the user is typing in one.
const TEXT_KEYS = new Set(['Ctrl+Z', 'Ctrl+Y', 'Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Shift+Z', 'Ctrl+B', 'Ctrl+I', 'Ctrl+U']);

function EmptySheet() {
  const t = useT();
  const busy = useStore((s) => s.busy);
  const feats = useFeatures((s) => s.features);
  return (
    <div className="empty">
      <div className="empty-sheet">
        <h1>{t('dropHere')}</h1>
        <p>{t('dropHint')}</p>
        <div className="empty-actions">
          <button className="btn btn-primary" onClick={() => void useStore.getState().openPicker('replace')} disabled={!!busy}>
            {t('chooseFile')}
          </button>
          <button className="btn" onClick={() => void useStore.getState().openSample()} disabled={!!busy}>
            {t('openSample')}
          </button>
        </div>
        {feats.map((f) => f.emptyState && <f.emptyState key={f.id} />)}
      </div>
    </div>
  );
}

export function App() {
  const t = useT();
  const hasDoc = useStore((s) => s.pages.length > 0);
  const mode = useStore((s) => s.mode);
  const rulers = useStore((s) => s.rulers);
  const toast = useStore((s) => s.toast);
  const busy = useStore((s) => s.busy);
  const dirty = useStore((s) => s.dirty);
  const docName = useStore((s) => s.docName);
  const feats = useFeatures((s) => s.features);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    document.title = docName ? `${dirty ? '• ' : ''}${docName} · Kagiz` : 'Kagiz';
  }, [docName, dirty]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (useStore.getState().dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  // The drop overlay must go away however a drag ends: a dialog may take the drop
  // for itself, or the drag may leave the window.
  useEffect(() => {
    const clear = () => setDragOver(false);
    window.addEventListener('drop', clear, true);
    window.addEventListener('dragend', clear, true);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('drop', clear, true);
      window.removeEventListener('dragend', clear, true);
      window.removeEventListener('blur', clear);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const combo = comboOf(e);
      if (combo === 'Ctrl+K') {
        e.preventDefault();
        s.setPalette(!s.paletteOpen);
        return;
      }
      // A modal dialog owns the keyboard.
      if (document.querySelector('dialog[open]') || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      // Really typing text: the field keeps its own undo, select-all, copy and paste.
      const writing =
        target instanceof HTMLTextAreaElement ||
        !!target?.isContentEditable ||
        (target instanceof HTMLInputElement && TEXT_TYPES.has(target.type));
      // Any other control (a size box, a dropdown, a slider, a checkbox) keeps plain keys
      // and the clipboard, but Ctrl+Z / Ctrl+Y still undo the document: after changing a
      // size or a colour the focus stays in that control, and undo must not go dead.
      const typing = writing || target instanceof HTMLInputElement || target instanceof HTMLSelectElement;
      const own = writing ? TEXT_KEYS : CONTROL_KEYS;
      if (typing && (own.has(combo) || !(e.ctrlKey || e.metaKey || /^F\d+$/.test(e.key)))) return;

      const cmd = allCommands().find(
        (c) => c.shortcut === combo || (combo === 'Ctrl+Shift+Z' && c.id === 'edit.redo') || (combo === 'Ctrl++' && c.id === 'view.zoomIn'),
      );
      if (cmd) {
        e.preventDefault();
        runCommand(cmd);
        return;
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey || !s.pages.length) {
        if (s.mode === 'pages' && !typing && combo === 'Ctrl+A') {
          e.preventDefault();
          s.select(s.pages.map((p) => p.key));
        }
        return;
      }
      const k = e.key.toLowerCase();
      if (s.mode === 'read') {
        if ((k === 'delete' || k === 'backspace') && s.selAnnot) s.removeAnnot(s.selAnnot);
        else if (k === 'escape') s.setTool('select');
        // single-key tool shortcuts belong to the tool strip; while another mode owns the page
        // (Redact, Measure, Edit, Prepare a form...) the strip is inert and so are its keys
        else if (TOOL_KEYS[k] && !FOREIGN_MODE.test(s.tool)) s.setTool(TOOL_KEYS[k]);
      } else if (k === 'delete' || k === 'backspace') {
        s.remove(s.selected);
      } else if (k === 'r') {
        s.rotate(s.selected, e.shiftKey ? -90 : 90);
      } else if (k === 'escape') {
        s.select([], null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      className={`app${dragOver ? ' is-dropping' : ''}${rulers ? '' : ' no-rulers'}`}
      onDragEnter={(e) => hasFiles(e) && !document.querySelector('dialog[open]') && setDragOver(true)}
      onDragOver={(e) => {
        if (hasFiles(e)) e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setDragOver(false);
        // an open dialog (Combine files) handles its own drops
        if (document.querySelector('dialog[open]')) return;
        const s = useStore.getState();
        void s.openFiles(Array.from(e.dataTransfer.files), s.mode === 'pages' && s.pages.length ? 'insert' : 'replace');
      }}
    >
      <TopBar />

      <main className="work">
        {hasDoc && <Sidebar />}
        {hasDoc && mode === 'read' && <Dock />}
        {mode === 'read' || !hasDoc ? (
          <div className="stage">
            <Viewer />
            {!hasDoc && <EmptySheet />}
          </div>
        ) : (
          <PagesGrid onInsert={() => void useStore.getState().openPicker('insert')} />
        )}
      </main>

      <StatusBar />

      {feats.flatMap((f) => (f.overlays ?? []).map((Overlay, i) => <Overlay key={`${f.id}:${i}`} />))}
      <Palette />
      <DialogHost />
      <MenuHost />

      {busy && (
        <div className="busy-veil" role="status" aria-live="polite">
          <div className="busy-card">
            <span className="busy-spin" aria-hidden />
            {busy}
          </div>
        </div>
      )}
      {toast && (
        <div className={`toast${toast.kind === 'error' ? ' is-error' : ''}`} role="status" key={toast.id}>
          {toast.text}
        </div>
      )}
      {dragOver && <div className="drop-veil">{t('dropHere')}</div>}
    </div>
  );
}
