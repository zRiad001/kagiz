import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Command as CommandIcon, Eye, FilePlus2, FolderOpen, LayoutList, Lock, Menu as MenuIcon, Redo2, Search, Settings, Undo2, X, type LucideIcon } from 'lucide-react';
import { effectiveProtection, useProtect } from '../features/protect/store';
import { allCommands, type Command } from '../features/api';
import { useStore, useT } from '../store';
import { openMenu, type MenuItem } from './kit';
import { commandEnabled, runCommand } from './Sidebar';

function Mark() {
  return (
    <svg className="brand-mark" viewBox="0 0 24 24" aria-hidden>
      <path d="M5 2.5h9.5L19 7v14.5H5z" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M14.5 2.5V7H19" fill="none" stroke="var(--ink)" strokeWidth="1.3" strokeLinejoin="round" />
      <rect x="7.5" y="11" width="9" height="3.6" rx=".8" fill="var(--mark)" />
      <path d="M8 17.6h6" stroke="var(--ink)" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

// The main menu, top to bottom. A name in MENU that is not a registered command is skipped.
const MENU: (string | { label: string; icon: LucideIcon; ids: string[] })[] = [
  'file.open',
  'recent.open',
  { label: 'Create', icon: FilePlus2, ids: ['create.blank', 'create.text', 'create.clipboard', 'combine.files'] },
  '-',
  'file.save',
  'file.saveAs',
  'print.print',
  'file.properties',
  '-',
  { label: 'View', icon: Eye, ids: [] },
  { label: 'Settings', icon: Settings, ids: ['preferences.open', 'preferences.shortcuts', 'defaultApp.set', 'about.show'] },
  '-',
  'recent.showInFolder',
  'tabs.new',
  'recent.newWindow',
  'file.close',
  'recent.exit',
];
// Zoom lives in the status bar; listing it again would only make the menu long.
const NOT_IN_MENU = new Set(['view.zoomIn', 'view.zoomOut', 'view.actual', 'view.fitWidth', 'view.fitPage']);

/** The main menu: file commands, then three short submenus, then the way to everything else. */
function mainMenu(): MenuItem[] {
  const s = useStore.getState();
  const hasDoc = s.pages.length > 0;
  const every = allCommands();
  const byId = new Map(every.map((c) => [c.id, c]));
  const item = (c: Command): MenuItem => ({
    label: c.title,
    icon: c.icon,
    shortcut: c.shortcut,
    checked: c.id === 'view.rulers' ? s.rulers : c.checked?.(),
    disabled: !commandEnabled(c, hasDoc),
    run: () => runCommand(c),
  });
  const listed = new Set<string>();
  const pick = (ids: string[]) =>
    ids.flatMap((id) => {
      const c = byId.get(id);
      if (!c) return [];
      listed.add(id);
      return [item(c)];
    });
  const out: MenuItem[] = [];
  for (const entry of MENU) {
    if (entry === '-') {
      if (out.length && out[out.length - 1] !== 'separator') out.push('separator');
    } else if (typeof entry === 'string') {
      out.push(...pick([entry]));
    } else if (entry.label === 'View') {
      // the visible view commands plus every on/off switch (those show a tick)
      const view = every.filter((c) => c.group === 'view' && !NOT_IN_MENU.has(c.id) && (!c.hidden || !!c.checked));
      out.push({ label: entry.label, icon: entry.icon, submenu: view.map(item) });
    } else {
      const sub = pick(entry.ids);
      if (entry.label === 'Settings') {
        // a file command nobody placed anywhere (added by a feature later) lands here rather than getting lost
        const stray = every.filter((c) => c.group === 'file' && !c.hidden && !listed.has(c.id) && !MENU.includes(c.id));
        sub.push(...stray.map(item));
      }
      if (sub.length) out.push({ label: entry.label, icon: entry.icon, submenu: sub });
    }
  }
  out.push('separator', { label: 'Search all commands', icon: CommandIcon, shortcut: 'Ctrl+K', run: () => useStore.getState().setPalette(true) });
  return out;
}

function SearchBox() {
  const t = useT();
  const open = useStore((s) => s.searchOpen);
  const hits = useStore((s) => s.hits);
  const active = useStore((s) => s.activeHit);
  const searching = useStore((s) => s.searching);
  const query = useStore((s) => s.query);
  const s = useStore.getState;
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) input.current?.select();
    else setText('');
  }, [open]);

  if (!open) {
    return (
      <button className="icon-btn" title={`${t('search')} (Ctrl+F)`} aria-label={t('search')} onClick={() => s().setSearchOpen(true)}>
        <Search size={18} aria-hidden />
      </button>
    );
  }

  const status = searching ? t('searching') : query.trim() ? (hits.length ? `${active + 1} / ${hits.length}` : t('searchNone')) : '';

  return (
    <div className="search" role="search">
      <Search size={16} aria-hidden />
      <input
        ref={input}
        autoFocus
        value={text}
        placeholder={t('search')}
        aria-label={t('search')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (text !== query) void s().runSearch(text);
            else s().stepHit(e.shiftKey ? -1 : 1);
          } else if (e.key === 'Escape') {
            s().setSearchOpen(false);
          }
        }}
      />
      <span className="search-status" aria-live="polite">
        {status}
      </span>
      <button className="icon-btn sm" disabled={!hits.length} aria-label={t('searchPrev')} title={t('searchPrev')} onClick={() => s().stepHit(-1)}>
        <ChevronUp size={16} aria-hidden />
      </button>
      <button className="icon-btn sm" disabled={!hits.length} aria-label={t('searchNext')} title={t('searchNext')} onClick={() => s().stepHit(1)}>
        <ChevronDown size={16} aria-hidden />
      </button>
      <button className="icon-btn sm" aria-label={t('closeSearch')} title={t('closeSearch')} onClick={() => s().setSearchOpen(false)}>
        <X size={16} aria-hidden />
      </button>
    </div>
  );
}

export function TopBar() {
  const t = useT();
  const docName = useStore((s) => s.docName);
  const dirty = useStore((s) => s.dirty);
  const mode = useStore((s) => s.mode);
  const hasDoc = useStore((s) => s.pages.length > 0);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const toolsOpen = useStore((s) => s.sidebar === 'tools');
  const busy = useStore((s) => s.busy);
  const s = useStore.getState;
  // re-read when the protect feature's own state changes
  useProtect((p) => p.settings ?? p.removed);
  const locked = hasDoc && effectiveProtection() !== null;

  return (
    <header className="top">
      <div className="top-left">
        <button className="btn btn-quiet menu-btn" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, mainMenu())}>
          <MenuIcon size={17} aria-hidden />
          Menu
        </button>
        <Mark />
        <span className={`doc-name${hasDoc ? '' : ' is-empty'}`} title={docName ?? undefined}>
          {docName ?? t('untitled')}
        </span>
        {dirty && <span className="dirty" title={t('unsaved')} aria-label={t('unsaved')} />}
        {locked && (
          <span className="doc-lock" title="Password-protected. The password is applied when you save" aria-label="Password-protected">
            <Lock size={14} aria-hidden />
          </span>
        )}
        <span className="sep" aria-hidden />
        <button
          className="btn btn-quiet tools-btn"
          aria-pressed={toolsOpen}
          disabled={!hasDoc}
          onClick={() => s().setSidebar(toolsOpen ? null : 'tools')}
        >
          <LayoutList size={16} aria-hidden />
          All tools
        </button>
        <div className="modes" role="tablist" aria-label="View">
          <button role="tab" aria-selected={mode === 'read'} disabled={!hasDoc} className="mode" onClick={() => s().setMode('read')}>
            Read
          </button>
          <button role="tab" aria-selected={mode === 'pages'} disabled={!hasDoc} className="mode" onClick={() => s().setMode('pages')}>
            Organise pages
          </button>
        </div>
      </div>

      <div className="top-right">
        {hasDoc && <SearchBox />}
        <button className="icon-btn" disabled={!canUndo} aria-label={t('undo')} title={`${t('undo')} (Ctrl+Z)`} onClick={() => s().undo()}>
          <Undo2 size={18} aria-hidden />
        </button>
        <button className="icon-btn" disabled={!canRedo} aria-label={t('redo')} title={`${t('redo')} (Ctrl+Y)`} onClick={() => s().redo()}>
          <Redo2 size={18} aria-hidden />
        </button>
        <span className="sep" aria-hidden />
        <button className="btn" onClick={() => void s().openPicker('replace')} title="Ctrl+O">
          <FolderOpen size={16} aria-hidden />
          {t('open')}
        </button>
        <button className="btn btn-primary" disabled={!hasDoc || !!busy} onClick={() => void s().save()} title="Ctrl+S">
          {t('save')}
        </button>
      </div>
    </header>
  );
}
