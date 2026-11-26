import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CornerDownRight,
  Crosshair,
  ExternalLink,
  IndentDecrease,
  IndentIncrease,
  Pencil,
  Trash2,
} from 'lucide-react';
import { Button, IconButton, confirmDialog, getSource, notify, openExternal, openMenu, state, useStore, type MenuItem } from '../app';
import { currentSpot } from '../../ui/Viewer';
import { view } from '../view-modes/store';
import { goToTarget, pageOf, type Target } from './dest';
import { findNode, newId, outline, undoOutline, useOutline, walk, type BNode } from './store';
import './outline.css';

/* ---------- adding ---------- */

/** Text selected on a page, if any, as a bookmark title. */
function selectedText(): string | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const node = sel.getRangeAt(0).commonAncestorContainer;
  const el = node instanceof Element ? node : node.parentElement;
  if (!el?.closest('.textLayer')) return null;
  const t = sel.toString().replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, 120) : null;
}

/** A target for the place currently in view. */
export async function targetHere(): Promise<Target | null> {
  const s = state();
  const spot = currentSpot();
  const index = spot?.index ?? s.current;
  const p = s.pages[index];
  if (!p) return null;
  const t: Target = { srcId: p.srcId, index: p.index, left: null, top: null };
  if (spot && spot.y > 4) {
    try {
      const proxy = await getSource(p.srcId).pdf.getPage(p.index + 1);
      const rotation = (proxy.rotate + p.rot + view().rot) % 360;
      if (rotation % 180 === 0) {
        const vp = proxy.getViewport({ scale: 1, rotation });
        t.top = Math.round(vp.convertToPdfPoint(0, spot.y)[1] * 100) / 100;
      }
    } catch {
      /* page top is fine */
    }
  }
  return t;
}

/** Adds a bookmark for the place in view: after the selected bookmark, else in page order. Then renames it. */
export async function addBookmark() {
  const s = state();
  if (!s.pages.length) return;
  const target = await targetHere();
  if (!target) return;
  const at = pageOf(target);
  const node: BNode = { id: newId(), title: selectedText() ?? `Page ${at + 1}`, target, open: false, children: [] };
  const { nodes, selected } = useOutline.getState();
  if (selected && findNode(nodes, selected)) {
    outline.add(node, selected, 'after');
  } else {
    const next = nodes.find((n) => pageOf(n.target) > at);
    outline.add(node, next?.id ?? null, next ? 'before' : 'after');
  }
  if (s.sidebar !== 'outline') s.setSidebar('outline');
  useOutline.setState({ renaming: node.id, selected: node.id });
}

/* ---------- the panel ---------- */

interface Row {
  node: BNode;
  level: number;
  parent: BNode | null;
  page: number;
}

function visibleRows(nodes: BNode[]): Row[] {
  const rows: Row[] = [];
  const rec = (ns: BNode[], level: number, parent: BNode | null) => {
    for (const n of ns) {
      rows.push({ node: n, level, parent, page: -1 });
      if (n.open) rec(n.children, level + 1, n);
    }
  };
  rec(nodes, 0, null);
  return rows;
}

async function activate(n: BNode) {
  if (n.target) {
    if (!(await goToTarget(n.target))) notify('That page is no longer in the document.', 'error');
  } else if (n.url) {
    openExternal(n.url);
  }
}

async function removeNode(n: BNode) {
  if (n.children.length) {
    const count = (function c(ns: BNode[]): number {
      return ns.reduce((sum, x) => sum + 1 + c(x.children), 0);
    })(n.children);
    const ok = await confirmDialog({
      title: 'Delete bookmark?',
      body: `“${n.title}” and the ${count} bookmark${count === 1 ? '' : 's'} inside it will be deleted.`,
      action: 'Delete bookmark',
      danger: true,
    });
    if (!ok) return;
  }
  outline.remove(n.id);
}

function RenameBox({ node }: { node: BNode }) {
  const [v, setV] = useState(node.title);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && v.trim() && v !== node.title) outline.rename(node.id, v);
    useOutline.setState({ renaming: null });
    requestAnimationFrame(() => (document.querySelector(`.bm-row[data-id="${node.id}"]`) as HTMLElement | null)?.focus());
  };
  return (
    <input
      className="input bm-input"
      value={v}
      aria-label="Bookmark name"
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setV(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        }
      }}
    />
  );
}

export function OutlinePanel() {
  const nodes = useOutline((s) => s.nodes);
  const loading = useOutline((s) => s.loading);
  const selected = useOutline((s) => s.selected);
  const renaming = useOutline((s) => s.renaming);
  const pages = useStore((s) => s.pages);
  const current = useStore((s) => s.current);
  const tree = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<{ id: string; where: 'before' | 'after' | 'inside' } | null>(null);
  const dragId = useRef<string | null>(null);
  /** a key in the tree changed the selection: keep the focus in the tree even if the focused row went away */
  const keepFocus = useRef(false);

  const rows = useMemo(() => {
    const r = visibleRows(nodes);
    for (const row of r) row.page = pageOf(row.node.target, pages);
    return r;
  }, [nodes, pages]);

  // The bookmark of the page in view: the last one, in reading order, that points at
  // this page or the nearest page before it. Inside a closed branch, its visible parent.
  const currentId = useMemo(() => {
    let best: BNode | null = null;
    let bestPage = -1;
    const parents = new Map<string, BNode | null>();
    walk(nodes, (n, parent) => {
      parents.set(n.id, parent);
      const p = pageOf(n.target, pages);
      if (p >= 0 && p <= current && p >= bestPage) {
        best = n;
        bestPage = p;
      }
    });
    let id: string | null = (best as BNode | null)?.id ?? null;
    const shown = new Set(rows.map((r) => r.node.id));
    while (id && !shown.has(id)) id = parents.get(id)?.id ?? null;
    return id;
  }, [nodes, pages, current, rows]);

  const hasNesting = nodes.some((n) => n.children.length);
  const focusId = selected && rows.some((r) => r.node.id === selected) ? selected : (currentId ?? rows[0]?.node.id ?? null);

  // keep the marked entry in sight while the user scrolls the document
  useEffect(() => {
    if (!currentId || tree.current?.contains(document.activeElement)) return;
    tree.current?.querySelector(`[data-id="${currentId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [currentId]);

  // keyboard focus follows the selection
  useEffect(() => {
    const inTree = !!tree.current?.contains(document.activeElement);
    const want = keepFocus.current;
    keepFocus.current = false;
    if (!tree.current || renaming || !(inTree || want)) return;
    const id = selected && rows.some((r) => r.node.id === selected) ? selected : rows[0]?.node.id;
    if (id) (tree.current.querySelector(`[data-id="${id}"]`) as HTMLElement | null)?.focus();
  }, [selected, renaming, rows]);

  const menuFor = (n: BNode): MenuItem[] => {
    const f = findNode(nodes, n.id);
    return [
      { label: n.url && !n.target ? 'Open web address' : 'Go to bookmark', icon: n.url && !n.target ? ExternalLink : CornerDownRight, run: () => void activate(n) },
      { label: 'Rename', icon: Pencil, shortcut: 'F2', run: () => useOutline.setState({ renaming: n.id }) },
      {
        label: 'Point to the current page',
        icon: Crosshair,
        run: async () => {
          const t = await targetHere();
          if (t) {
            outline.setTarget(n.id, t);
            notify('Bookmark now points to this page');
          }
        },
      },
      'separator',
      { label: 'Add bookmark after', icon: BookmarkPlus, run: () => void addAfter(n, 'after') },
      { label: 'Add bookmark inside', icon: BookmarkPlus, run: () => void addAfter(n, 'inside') },
      'separator',
      { label: 'Move up', icon: ArrowUp, shortcut: 'Alt+Up', disabled: !f || f.i === 0, run: () => outline.shift(n.id, -1) },
      { label: 'Move down', icon: ArrowDown, shortcut: 'Alt+Down', disabled: !f || f.i === f.siblings.length - 1, run: () => outline.shift(n.id, 1) },
      { label: 'Move in one level', icon: IndentIncrease, shortcut: 'Alt+Right', disabled: !f || f.i === 0, run: () => outline.indent(n.id, 1) },
      { label: 'Move out one level', icon: IndentDecrease, shortcut: 'Alt+Left', disabled: !f?.parent, run: () => outline.indent(n.id, -1) },
      'separator',
      { label: 'Delete', icon: Trash2, shortcut: 'Delete', danger: true, run: () => void removeNode(n) },
    ];
  };

  const addAfter = async (n: BNode, where: 'after' | 'inside') => {
    const target = await targetHere();
    if (!target) return;
    const node: BNode = { id: newId(), title: selectedText() ?? `Page ${pageOf(target) + 1}`, target, open: false, children: [] };
    outline.add(node, n.id, where);
    useOutline.setState({ renaming: node.id });
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (renaming) return;
    const i = rows.findIndex((r) => r.node.id === focusId);
    const row = rows[i];
    const sel = (r: Row | undefined) => r && outline.select(r.node.id);
    const combo = `${e.ctrlKey || e.metaKey ? 'Ctrl+' : ''}${e.altKey ? 'Alt+' : ''}${e.key}`;
    let handled = true;
    switch (combo) {
      case 'ArrowDown':
        sel(rows[Math.min(rows.length - 1, i + 1)]);
        break;
      case 'ArrowUp':
        sel(rows[Math.max(0, i - 1)]);
        break;
      case 'Home':
        sel(rows[0]);
        break;
      case 'End':
        sel(rows[rows.length - 1]);
        break;
      case 'ArrowRight':
        if (row?.node.children.length) {
          if (!row.node.open) outline.setOpen(row.node.id, true);
          else sel(rows[i + 1]);
        }
        break;
      case 'ArrowLeft':
        if (row?.node.open && row.node.children.length) outline.setOpen(row.node.id, false);
        else if (row?.parent) outline.select(row.parent.id);
        break;
      case 'Enter':
      case ' ':
        if (row) {
          outline.select(row.node.id);
          void activate(row.node);
        }
        break;
      case 'F2':
        if (row) useOutline.setState({ renaming: row.node.id, selected: row.node.id });
        break;
      case 'Delete':
        if (row) void removeNode(row.node);
        break;
      case 'Alt+ArrowUp':
        if (row) outline.shift(row.node.id, -1);
        break;
      case 'Alt+ArrowDown':
        if (row) outline.shift(row.node.id, 1);
        break;
      case 'Alt+ArrowRight':
        if (row) outline.indent(row.node.id, 1);
        break;
      case 'Alt+ArrowLeft':
        if (row) outline.indent(row.node.id, -1);
        break;
      case 'Ctrl+z':
      case 'Ctrl+Z':
        handled = undoOutline(-1);
        break;
      case 'Ctrl+y':
      case 'Ctrl+Y':
        handled = undoOutline(1);
        break;
      case 'ContextMenu':
        if (row) {
          const el = tree.current?.querySelector(`[data-id="${row.node.id}"]`);
          if (el) openMenu(el, menuFor(row.node));
        }
        break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
      keepFocus.current = true;
    }
  };

  const dropWhere = (e: DragEvent<HTMLElement>): 'before' | 'after' | 'inside' => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = (e.clientY - r.top) / r.height;
    return f < 0.3 ? 'before' : f > 0.7 ? 'after' : 'inside';
  };

  return (
    <div className="bm">
      <div className="bm-bar">
        <Button variant="quiet" icon={BookmarkPlus} onClick={() => void addBookmark()} title="Add a bookmark for the place in view (Ctrl+B)">
          Add
        </Button>
        <span className="bm-bar-gap" />
        {hasNesting && (
          <>
            <IconButton icon={ChevronsUpDown} label="Expand all" small onClick={() => outline.setAllOpen(true)} />
            <IconButton icon={ChevronsDownUp} label="Collapse all" small onClick={() => outline.setAllOpen(false)} />
          </>
        )}
      </div>

      {loading && !rows.length && <p className="side-empty">Reading bookmarks…</p>}
      {!loading && !rows.length && (
        <p className="side-empty">
          This document has no bookmarks. Bookmarks work like a table of contents: click one to jump to its page. To add one for
          the page you are reading, use Add or press Ctrl+B.
        </p>
      )}

      {rows.length > 0 && (
        <div className="side-scroll bm-tree" role="tree" aria-label="Bookmarks" ref={tree} onKeyDown={onKey}>
          {rows.map((r) => {
            const n = r.node;
            const gone = !!n.target && r.page < 0;
            const cls = [
              'bm-row',
              n.id === currentId ? 'is-current' : '',
              n.id === selected ? 'is-selected' : '',
              gone ? 'is-gone' : '',
              drop?.id === n.id ? `drop-${drop.where}` : '',
            ].join(' ');
            const hint = gone
              ? 'This page is no longer in the document'
              : n.target
                ? `Page ${r.page + 1}`
                : n.url
                  ? n.url
                  : 'This bookmark does not lead anywhere';
            return (
              <div
                key={n.id}
                data-id={n.id}
                role="treeitem"
                aria-level={r.level + 1}
                aria-expanded={n.children.length ? n.open : undefined}
                aria-selected={n.id === selected}
                aria-current={n.id === currentId ? 'location' : undefined}
                tabIndex={n.id === focusId ? 0 : -1}
                className={cls}
                style={{ paddingLeft: 4 + r.level * 16 }}
                title={`${n.title} (${hint})`}
                draggable={!renaming}
                onFocus={() => {
                  if (useOutline.getState().selected !== n.id) outline.select(n.id);
                }}
                onClick={() => {
                  outline.select(n.id);
                  void activate(n);
                }}
                onDoubleClick={(e) => {
                  e.preventDefault();
                  useOutline.setState({ renaming: n.id, selected: n.id });
                }}
                onContextMenu={(e: MouseEvent) => {
                  e.preventDefault();
                  outline.select(n.id);
                  openMenu({ x: e.clientX, y: e.clientY }, menuFor(n));
                }}
                onDragStart={(e) => {
                  dragId.current = n.id;
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', n.title);
                }}
                onDragOver={(e) => {
                  if (!dragId.current || dragId.current === n.id) return;
                  e.preventDefault();
                  const where = dropWhere(e);
                  if (drop?.id !== n.id || drop.where !== where) setDrop({ id: n.id, where });
                }}
                onDragLeave={() => setDrop((d) => (d?.id === n.id ? null : d))}
                onDrop={(e) => {
                  e.preventDefault();
                  const from = dragId.current;
                  setDrop(null);
                  dragId.current = null;
                  if (from) outline.moveTo(from, n.id, dropWhere(e));
                }}
                onDragEnd={() => {
                  dragId.current = null;
                  setDrop(null);
                }}
              >
                <span
                  className="bm-twisty"
                  aria-hidden
                  onClick={(e) => {
                    if (!n.children.length) return;
                    e.stopPropagation();
                    outline.setOpen(n.id, !n.open);
                  }}
                >
                  {n.children.length > 0 && <ChevronRight size={14} className={n.open ? 'is-open' : ''} />}
                </span>
                {renaming === n.id ? (
                  <RenameBox node={n} />
                ) : (
                  <span
                    className="bm-title"
                    style={{
                      fontWeight: n.bold ? 600 : undefined,
                      fontStyle: n.italic ? 'italic' : undefined,
                    }}
                  >
                    {n.title}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
