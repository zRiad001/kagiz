import { useEffect, useMemo, useState } from 'react';
import { Files, LayoutList, Search } from 'lucide-react';
import { GROUPS, useFeatureTick, useFeatures, type Command, type SidePanel } from '../features/api';
import { useStore } from '../store';
import { ThumbRail } from './ThumbRail';

/** Runs a command the same way from every surface (menu, tools list, palette, keyboard). */
export function runCommand(c: Command) {
  const s = useStore.getState();
  if (c.needsDoc !== false && !s.pages.length) return;
  if (c.enabled && !c.enabled()) return;
  void Promise.resolve(c.run()).catch((e) => {
    console.error(e);
    useStore.getState().notify(`${c.title} failed.`, 'error');
  });
}

export const commandEnabled = (c: Command, hasDoc: boolean) => (c.needsDoc === false || hasDoc) && (!c.enabled || c.enabled());

// Most used first inside each group. A command that is not listed keeps its place after these.
const TOOL_ORDER = [
  // Edit
  'edit-content.start', 'edit-content.text', 'edit-content.image', 'edit-content.link', 'find-replace.open', 'headerFooter.add', 'watermark.add',
  'background.add', 'outline.add', 'attachments.add', 'headerFooter.bates',
  // Organise pages
  'pages.organise', 'combine.files', 'pages.insertPdf', 'page-insert.blank', 'page-insert.images', 'pages.delete', 'pages.rotate', 'pages.extract',
  'split.document', 'replace-pages.replace', 'pages.crop', 'pages.resize', 'page-labels.number',
  // Fill and sign
  'sign.open', 'sign.tick', 'sign.date', 'sign.cross', 'sign.dot', 'forms.prepare', 'forms.clear', 'forms.import', 'forms.export', 'forms.flatten',
  'certificates.sign', 'certificates.create',
  // Review
  'annot.highlight', 'annot.note', 'annot.text', 'annot.ink', 'stamps.open', 'stamps.image', 'measure.start', 'compare.run', 'flatten.all',
  // Protect
  'protect.password', 'redact.start', 'redact.find', 'protect.hidden', 'protect.remove', 'certificates.remove',
  // Convert and export
  'convert-word.export', 'convert-excel.export', 'export-images.run', 'export-text.run', 'ocr.recognize', 'optimize.reduce',
];
const rankOf = (id: string) => {
  const i = TOOL_ORDER.indexOf(id);
  return i < 0 ? TOOL_ORDER.length : i;
};
// These only open a side tab or are a click away on the tool strip: the palette still finds them.
const NOT_IN_TOOLS = new Set(['attachments.show', 'comments.show', 'search.advanced', 'snapshot.take', 'forms.highlight', 'certificates.show']);

/** Why a row is greyed out, for its tooltip. */
function whyDisabled(c: Command, hasDoc: boolean): string {
  if (c.needsDoc !== false && !hasDoc) return 'Open a document first';
  return c.disabledReason?.() ?? 'Not available for this document';
}

/** "All tools": every command, grouped, with a filter box. */
function ToolsPanel() {
  const feats = useFeatures((s) => s.features);
  const hasDoc = useStore((s) => s.pages.length > 0);
  // re-evaluate `enabled` when the things most commands depend on change
  useStore((s) => s.selected.length + s.past.length + s.future.length + s.annots.length);
  const [q, setQ] = useState('');
  // Features keep state of their own (form fields found, protection set...) that
  // decides whether a command is enabled; look again a couple of times a second.
  useFeatureTick();

  const groups = useMemo(() => {
    const all = feats
      .flatMap((f) => f.commands ?? [])
      .filter((c) => !c.hidden && !NOT_IN_TOOLS.has(c.id) && c.group !== 'file' && c.group !== 'view')
      .map((c, i) => ({ c, i }))
      .sort((a, b) => rankOf(a.c.id) - rankOf(b.c.id) || a.i - b.i)
      .map((x) => x.c);
    const needle = q.trim().toLowerCase();
    const match = needle
      ? all.filter((c) => `${c.title} ${c.description ?? ''} ${c.keywords ?? ''}`.toLowerCase().includes(needle))
      : all;
    return GROUPS.map((g) => ({ ...g, items: match.filter((c) => c.group === g.id) })).filter((g) => g.items.length);
  }, [feats, q]);

  return (
    <div className="tools">
      <label className="tools-filter">
        <Search size={15} aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a tool" aria-label="Find a tool" />
      </label>
      <div className="tools-list">
        {groups.map((g) => (
          <section key={g.id}>
            <h3>{g.title}</h3>
            {g.items.map((c) => {
              const Icon = c.icon;
              return (
                <button
                  key={c.id}
                  className="tool-row"
                  aria-pressed={c.checked ? c.checked() : undefined}
                  disabled={!commandEnabled(c, hasDoc)}
                  onClick={() => runCommand(c)}
                  title={commandEnabled(c, hasDoc) ? c.description : whyDisabled(c, hasDoc)}
                >
                  <span className="tool-icon">{Icon && <Icon size={17} aria-hidden />}</span>
                  <span className="tool-text">
                    <span className="tool-title">{c.title}</span>
                    {c.description && <span className="tool-desc">{c.description}</span>}
                  </span>
                </button>
              );
            })}
          </section>
        ))}
        {!groups.length && <p className="tools-empty">No tool matches “{q}”.</p>}
      </div>
    </div>
  );
}

const BUILT_IN: SidePanel[] = [
  { id: 'tools', title: 'All tools', icon: LayoutList, order: -1, width: 280, component: ToolsPanel },
  { id: 'pages', title: 'Pages', icon: Files, order: 0, width: 132, component: ThumbRail },
];

/** Left navigation pane: a strip of tabs plus the open panel. */
export function Sidebar() {
  const feats = useFeatures((s) => s.features);
  const open = useStore((s) => s.sidebar);
  const setSidebar = useStore((s) => s.setSidebar);
  const organising = useStore((s) => s.mode === 'pages');
  // A panel may appear or disappear with state its feature keeps to itself (a document
  // turns out to have attachments, signatures...), so look again twice a second.
  useFeatureTick();

  const panels = useMemo(
    () => [...BUILT_IN, ...feats.flatMap((f) => f.sidePanels ?? [])].sort((a, b) => (a.order ?? 10) - (b.order ?? 10)),
    [feats],
  );
  // The page strip would only repeat what the Organise pages screen already shows.
  const usable = organising ? panels.filter((p) => p.id !== 'pages') : panels;
  const shown = usable.filter((p) => !p.visible || p.visible() || p.id === open);
  const active = usable.find((p) => p.id === open);
  const Panel = active?.component;

  return (
    <aside className="side">
      <div className="side-tabs" role="tablist" aria-orientation="vertical" aria-label="Side panels">
        {shown.map((p) => (
          <button
            key={p.id}
            role="tab"
            className="icon-btn"
            aria-selected={open === p.id}
            aria-pressed={open === p.id}
            aria-label={p.title}
            title={p.title}
            onClick={() => setSidebar(open === p.id ? null : p.id)}
          >
            <p.icon size={18} aria-hidden />
          </button>
        ))}
      </div>
      {Panel && active && (
        <div className="side-panel" style={{ width: active.width ?? 264 }} role="tabpanel" aria-label={active.title}>
          {active.id !== 'pages' && <h2 className="side-title">{active.title}</h2>}
          <Panel />
        </div>
      )}
    </aside>
  );
}
