import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarDays,
  Camera,
  Check,
  Circle,
  Cloud,
  Dot,
  Eraser,
  Hand,
  Highlighter,
  ImagePlus,
  MessageSquareQuote,
  Minus,
  MousePointer2,
  MoveUpRight,
  Pencil,
  Pentagon,
  Signature,
  Square,
  Stamp,
  StickyNote,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Waypoints,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  applyStyle,
  bindStore,
  COLORS,
  FILLABLE,
  isAnnotTool,
  labelOf,
  startEditing,
  styleOf,
  useAnnotUi,
  type Annot,
  type AnnotKind,
  type Style,
  type Tool,
} from '../annot';
import { allCommands, useFeatures } from '../features/api';
import { useStore } from '../store';
import { openMenu } from './kit';
import './annot.css';

bindStore(useStore);

interface ToolDef {
  label: string;
  key?: string;
  icon: LucideIcon;
}

/** Runs a command another feature registered (Hand, Snapshot, Sign...). False when it is not there. */
function runCommand(id: string): boolean {
  const c = allCommands().find((x) => x.id === id);
  if (!c) return false;
  void Promise.resolve()
    .then(() => c.run())
    .catch((e) => console.error(e));
  return true;
}

export const TOOL_DEFS: Record<Tool, ToolDef> = {
  select: { label: 'Select and move', key: 'V', icon: MousePointer2 },
  highlight: { label: 'Highlight text', key: 'H', icon: Highlighter },
  underline: { label: 'Underline text', key: 'U', icon: Underline },
  strike: { label: 'Strike through text', key: 'S', icon: Strikethrough },
  text: { label: 'Text box', key: 'T', icon: Type },
  callout: { label: 'Callout', icon: MessageSquareQuote },
  note: { label: 'Sticky note', key: 'N', icon: StickyNote },
  ink: { label: 'Pen', key: 'P', icon: Pencil },
  eraser: { label: 'Eraser', key: 'E', icon: Eraser },
  rect: { label: 'Rectangle', key: 'R', icon: Square },
  ellipse: { label: 'Ellipse', key: 'O', icon: Circle },
  cloud: { label: 'Cloud', icon: Cloud },
  polygon: { label: 'Polygon', icon: Pentagon },
  line: { label: 'Line', key: 'L', icon: Minus },
  arrow: { label: 'Arrow', key: 'A', icon: MoveUpRight },
  polyline: { label: 'Polyline', icon: Waypoints },
  stamp: { label: 'Add image stamp', icon: ImagePlus },
};

/** Icon of each annotation kind, for lists (the comments panel). */
export const KIND_ICON = (kind: AnnotKind): LucideIcon => TOOL_DEFS[kind].icon;

/** Icon of one annotation: like KIND_ICON, but tells signatures, stamps and images apart. */
export function annotIcon(a: Annot): LucideIcon {
  if (a.kind !== 'stamp') return KIND_ICON(a.kind);
  if (a.label === 'Signature' || a.label === 'Initials') return Signature;
  if (a.label === 'Tick') return Check;
  if (a.label === 'Cross') return X;
  if (a.label === 'Dot') return Dot;
  return a.art ? Stamp : ImagePlus;
}

/** A dock button that runs a command of another feature, pressed while `on` says so. */
interface Action {
  id: string;
  label: string;
  icon: LucideIcon;
  command: string;
  on: (tool: string, source: string | undefined) => boolean;
  /** the shortcut shown in the tooltip */
  key?: string;
}

type Item =
  | { kind: 'tools'; id: string; tools: Tool[]; title?: string; gap?: boolean }
  | { kind: 'actions'; id: string; actions: Action[]; title?: string; gap?: boolean; end?: boolean };

const placed = (source: string) => (tool: string, src: string | undefined) => tool === 'stamp' && src === source;

/** Fill and sign quick marks: one button, the marks in its flyout. */
const MARKS: Action[] = [
  { id: 'tick', label: 'Tick', icon: Check, command: 'sign.tick', on: (t) => t === 'stamp' && useAnnotUi.getState().placing?.mark === 'tick' },
  { id: 'cross', label: 'Cross', icon: X, command: 'sign.cross', on: (t) => t === 'stamp' && useAnnotUi.getState().placing?.mark === 'cross' },
  { id: 'dot', label: 'Dot', icon: Dot, command: 'sign.dot', on: (t) => t === 'stamp' && useAnnotUi.getState().placing?.mark === 'dot' },
  { id: 'date', label: "Today's date", icon: CalendarDays, command: 'sign.date', on: (t) => t === 'stamp' && useAnnotUi.getState().placing?.mark === 'date' },
];

/** The dock, top to bottom. Related tools share one button with a flyout. */
const ITEMS: Item[] = [
  { kind: 'tools', id: 'select', tools: ['select'] },
  { kind: 'tools', id: 'highlight', tools: ['highlight'], gap: true },
  { kind: 'tools', id: 'underline', tools: ['underline'] },
  { kind: 'tools', id: 'strike', tools: ['strike'] },
  { kind: 'tools', id: 'text', tools: ['text', 'callout'], title: 'Text tools', gap: true },
  { kind: 'tools', id: 'note', tools: ['note'] },
  { kind: 'tools', id: 'pen', tools: ['ink'], gap: true },
  { kind: 'tools', id: 'eraser', tools: ['eraser'] },
  { kind: 'tools', id: 'shapes', tools: ['rect', 'ellipse', 'cloud', 'polygon'], title: 'Shapes', gap: true },
  { kind: 'tools', id: 'lines', tools: ['line', 'arrow', 'polyline'], title: 'Lines' },
  {
    kind: 'actions',
    id: 'sign',
    gap: true,
    actions: [{ id: 'sign', label: 'Sign', icon: Signature, command: 'sign.open', on: placed('sign'), key: 'Ctrl+Shift+G' }],
  },
  { kind: 'actions', id: 'marks', title: 'Fill-in marks', actions: MARKS },
  {
    kind: 'actions',
    id: 'image',
    gap: true,
    actions: [{ id: 'image', label: 'Add image stamp', icon: ImagePlus, command: 'stamps.image', on: placed('image'), key: 'I' }],
  },
  { kind: 'actions', id: 'stamp', actions: [{ id: 'stamp', label: 'Add stamp', icon: Stamp, command: 'stamps.open', on: placed('stamp') }] },
  {
    kind: 'actions',
    id: 'hand',
    end: true,
    actions: [{ id: 'hand', label: 'Hand tool', icon: Hand, command: 'view.hand', on: (t) => t === 'hand' }],
  },
  {
    kind: 'actions',
    id: 'snapshot',
    actions: [{ id: 'snapshot', label: 'Take a snapshot', icon: Camera, command: 'snapshot.take', on: (t) => t === 'snapshot.area' }],
  },
];

export const TOOL_KEYS: Record<string, Tool> = Object.fromEntries(
  (Object.entries(TOOL_DEFS) as [Tool, ToolDef][]).filter(([, d]) => d.key).map(([t, d]) => [d.key!.toLowerCase(), t]),
);

const groupOf = (t: string) => ITEMS.find((g) => g.kind === 'tools' && (g.tools as string[]).includes(t));
const tip = (t: Tool) => `${TOOL_DEFS[t].label}${TOOL_DEFS[t].key ? ` (${TOOL_DEFS[t].key})` : ''}`;

/** Opens a flyout to the right of a dock button, its first item level with the button. */
function flyoutAt(btn: HTMLElement, items: Parameters<typeof openMenu>[1]) {
  const r = btn.getBoundingClientRect();
  openMenu({ x: r.right + 6, y: r.top - 4 }, items);
}

function GroupButton({ group }: { group: Extract<Item, { kind: 'tools' }> }) {
  const tool = useStore((s) => s.tool);
  const pick = useAnnotUi((s) => s.groupPick[group.id]) as Tool | undefined;
  const multi = group.tools.length > 1;
  const shown: Tool = (group.tools as string[]).includes(tool) ? (tool as Tool) : (pick ?? group.tools[0]);
  const { icon: Icon } = TOOL_DEFS[shown];
  const ref = useRef<HTMLButtonElement>(null);

  const flyout = () =>
    flyoutAt(ref.current!, [
      { heading: group.title ?? '' },
      ...group.tools.map((t) => ({
        label: TOOL_DEFS[t].label,
        icon: TOOL_DEFS[t].icon,
        shortcut: TOOL_DEFS[t].key,
        checked: t === tool,
        run: () => useStore.getState().setTool(t),
      })),
    ]);

  return (
    <button
      ref={ref}
      className={`icon-btn${group.gap ? ' gap-before' : ''}${multi ? ' dock-multi' : ''}`}
      aria-pressed={tool === shown}
      aria-label={TOOL_DEFS[shown].label}
      aria-haspopup={multi ? 'menu' : undefined}
      title={multi ? `${tip(shown)}. Click again or right-click for more ${group.title?.toLowerCase()}` : tip(shown)}
      onClick={() => {
        if (multi && tool === shown) flyout();
        else useStore.getState().setTool(shown);
      }}
      onContextMenu={(e) => {
        if (!multi) return;
        e.preventDefault();
        flyout();
      }}
    >
      <Icon size={18} aria-hidden />
    </button>
  );
}

function ActionButton({ item }: { item: Extract<Item, { kind: 'actions' }> }) {
  const tool = useStore((s) => s.tool);
  const source = useAnnotUi((s) => s.placing?.source);
  useAnnotUi((s) => s.placing?.mark); // pressed state of the marks
  const pick = useAnnotUi((s) => s.groupPick[item.id]);
  const ref = useRef<HTMLButtonElement>(null);
  const multi = item.actions.length > 1;
  const active = item.actions.find((a) => a.on(tool, source));
  const shown = active ?? item.actions.find((a) => a.id === pick) ?? item.actions[0];
  const available = allCommands().some((c) => c.id === shown.command);
  const Icon = shown.icon;
  const remember = (a: Action) => {
    if (multi) useAnnotUi.setState((s) => ({ groupPick: { ...s.groupPick, [item.id]: a.id } }));
  };
  const flyout = () =>
    flyoutAt(ref.current!, [
      { heading: item.title ?? '' },
      ...item.actions.map((a) => ({
        label: a.label,
        icon: a.icon,
        shortcut: a.key,
        checked: a.on(tool, source),
        disabled: !allCommands().some((c) => c.id === a.command),
        run: () => {
          remember(a);
          runCommand(a.command);
        },
      })),
    ]);
  const title = `${shown.label}${shown.key ? ` (${shown.key})` : ''}${multi ? `. Click again or right-click for more ${item.title?.toLowerCase()}` : ''}`;
  return (
    <button
      ref={ref}
      className={`icon-btn${item.gap ? ' gap-before' : ''}${item.end ? ' dock-end' : ''}${multi ? ' dock-multi' : ''}`}
      aria-pressed={!!active}
      aria-label={shown.label}
      aria-haspopup={multi ? 'menu' : undefined}
      title={title}
      disabled={!available}
      onClick={() => {
        if (multi && active) flyout();
        else if (active && !multi) useStore.getState().setTool('select');
        else {
          remember(shown);
          runCommand(shown.command);
        }
      }}
      onContextMenu={(e) => {
        if (!multi) return;
        e.preventDefault();
        flyout();
      }}
    >
      <Icon size={18} aria-hidden />
    </button>
  );
}

/** Vertical tool strip between the side panel and the mat. */
export function Dock() {
  const tool = useStore((s) => s.tool);
  // other features register their commands after the dock first renders
  useFeatureCount();

  // Remember the last tool of each group, so its button shows it.
  useEffect(() => {
    const g = groupOf(tool);
    if (g && g.kind === 'tools' && g.tools.length > 1) useAnnotUi.setState((s) => ({ groupPick: { ...s.groupPick, [g.id]: tool } }));
  }, [tool]);

  // Whatever was waiting to be placed is dropped when another tool is picked; the
  // placing tool never stays on with nothing to place.
  useEffect(() => {
    if (tool === 'stamp') {
      if (!useAnnotUi.getState().placing) useStore.getState().setTool('select');
    } else if (useAnnotUi.getState().placing) {
      useAnnotUi.setState({ placing: null });
    }
  }, [tool]);

  // A click on an empty part of a page clears the annotation selection.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest?.('.mat')) return;
      if (t.closest('[data-annot], [data-annot-sel], .ann-popup, .ann-editor')) return;
      const s = useStore.getState();
      if (s.selAnnot) s.selectAnnot(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, []);

  const render = (g: Item) =>
    g.kind === 'tools' ? (
      <GroupButton key={g.id} group={g} />
    ) : (
      <Fragment key={g.id}>
        {g.end && <span className="dock-spring" aria-hidden />}
        <ActionButton item={g} />
      </Fragment>
    );
  const busy = foreignMode(tool);
  const first = ITEMS.findIndex((g) => g.id !== 'select');
  const last = ITEMS.findIndex((g) => g.kind === 'actions' && g.end);

  return (
    <div className="dock" role="toolbar" aria-label="Annotation tools" aria-orientation="vertical">
      {ITEMS.slice(0, first).map(render)}
      {/* While another feature owns the page (Redact, Measure...), the annotation tools
          stay in place but dimmed and inert, so nothing is picked by accident. The
          outer strip keeps the tooltip: an inert element shows none. */}
      <div className={`dock-annot${busy ? ' is-busy' : ''}`} title={busy ? `Finish ${busy} first (Esc)` : undefined}>
        <div className="dock-annot-tools" inert={!!busy}>
          {ITEMS.slice(first, last).map(render)}
        </div>
      </div>
      {ITEMS.slice(last).map(render)}
      <PropsBar />
    </div>
  );
}

/** Tools of the dock itself and the view tools that may run alongside anything. */
const OWN_TOOLS = new Set<string>([...Object.keys(TOOL_DEFS), 'hand', 'snapshot.area']);

/** What another feature is doing with the page, in words ('redacting'), or null when the dock's tools are free. */
function foreignMode(tool: string): string | null {
  if (OWN_TOOLS.has(tool)) return null;
  const words: [string, string][] = [
    ['redact.', 'redacting'],
    ['measure.', 'measuring'],
    ['edit-content.', 'editing the page text'],
    ['forms.prepare', 'preparing the form'],
    ['certificates.', 'placing the signature field'],
    ['crop.', 'cropping'],
    ['links.', 'editing links'],
  ];
  return words.find(([prefix]) => tool.startsWith(prefix))?.[1] ?? 'the current tool';
}

function useFeatureCount() {
  return useFeatures((s) => s.features.length);
}

/* ---------- properties bar ---------- */

/**
 * The properties bar's fixed slot, in CSS px measured up from the bottom edge of the
 * reading area (.mat): it occupies BAR_BOTTOM .. BAR_BOTTOM + BAR_HEIGHT (14..54).
 * Other floating bars of the reading view (Read aloud, mode pills) must sit at
 * STACK_ABOVE (64 px) or higher so the two never overlap.
 */
export const BAR_BOTTOM = 14;
export const BAR_HEIGHT = 40;
export const STACK_ABOVE = BAR_BOTTOM + BAR_HEIGHT + 10;

type Field = 'color' | 'width' | 'opacity' | 'fill' | 'size';

const FIELDS: Record<AnnotKind, Field[]> = {
  highlight: ['color', 'opacity'],
  underline: ['color', 'opacity'],
  strike: ['color', 'opacity'],
  ink: ['color', 'width', 'opacity'],
  rect: ['color', 'width', 'fill', 'opacity'],
  ellipse: ['color', 'width', 'fill', 'opacity'],
  cloud: ['color', 'width', 'fill', 'opacity'],
  polygon: ['color', 'width', 'fill', 'opacity'],
  line: ['color', 'width', 'opacity'],
  arrow: ['color', 'width', 'opacity'],
  polyline: ['color', 'width', 'opacity'],
  text: ['color', 'size', 'fill', 'width', 'opacity'],
  callout: ['color', 'size', 'fill', 'width', 'opacity'],
  note: ['color', 'opacity'],
  stamp: ['opacity'],
};

const HINTS: Partial<Record<Tool, string>> = {
  highlight: 'Select text to highlight it',
  underline: 'Select text to underline it',
  strike: 'Select text to strike it through',
  text: 'Click on the page and type',
  callout: 'Click where the arrow points, then type',
  note: 'Click to place a note',
  polygon: 'Click each corner, double-click to finish',
  polyline: 'Click each point, double-click to finish',
  eraser: 'Drag across pen strokes to erase them',
};

const WIDTHS = [0.5, 1, 1.5, 2, 3, 4, 6, 8, 12];
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];
const OPACITIES = [1, 0.8, 0.6, 0.4, 0.2];
const FILLS = ['#ffffff', ...COLORS];

const fmt = (v: number) => String(Math.round(v * 10) / 10);

/** Keeps the focus where it is (in the text being typed) when a bar control is pressed. */
const keepFocus = { onPointerDown: (e: ReactPointerEvent) => e.preventDefault() };

function Pop({
  label,
  value,
  open,
  setOpen,
  below,
  children,
  wide,
}: {
  label: string;
  value: ReactNode;
  open: boolean;
  setOpen: (v: boolean) => void;
  below: boolean;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <span className="ann-pop-wrap">
      <button
        type="button"
        className="ann-bar-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={label}
        {...keepFocus}
        onClick={() => setOpen(!open)}
      >
        <span className="ann-bar-label">{label}</span>
        {value}
      </button>
      {open && (
        <div className={`ann-pop${below ? ' below' : ''}${wide ? ' wide' : ''}`} role="listbox" aria-label={label} {...keepFocus}>
          {children}
        </div>
      )}
    </span>
  );
}

function Options<T extends number>({ values, value, show, pick }: { values: T[]; value: T; show: (v: T) => string; pick: (v: T) => void }) {
  return (
    <>
      {values.map((v) => (
        <button key={v} type="button" role="option" className="ann-opt" aria-selected={Math.abs(v - value) < 0.01} onClick={() => pick(v)}>
          {show(v)}
        </button>
      ))}
    </>
  );
}

function PropsBar() {
  const tool = useStore((s) => s.tool);
  const selAnnot = useStore((s) => s.selAnnot);
  const annots = useStore((s) => s.annots);
  const mode = useStore((s) => s.mode);
  const editing = useAnnotUi((s) => s.editing);
  const styles = useAnnotUi((s) => s.styles);
  const [open, setOpen] = useState<Field | null>(null);
  const [pos, setPos] = useState<CSSProperties | null>(null);
  /** the preview carried by the cursor is under the bar: the bar fades and lets clicks through */
  const [under, setUnder] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => setUnder(false), [tool]);
  useEffect(() => {
    if (tool !== 'stamp') return;
    let frame = 0;
    const check = () => {
      frame = 0;
      const g = document.querySelector('.ann-ghost')?.getBoundingClientRect();
      const b = bar.current?.getBoundingClientRect();
      setUnder(!!g && !!b && g.right > b.left - 8 && g.left < b.right + 8 && g.bottom > b.top - 8 && g.top < b.bottom + 8);
    };
    const onMove = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    document.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      document.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(frame);
    };
  }, [tool]);

  const selected = selAnnot ? annots.find((a) => a.id === selAnnot) : undefined;
  const target = editing?.annot ?? selected;
  const kind: AnnotKind | null = target?.kind ?? (isAnnotTool(tool) && tool !== 'eraser' ? (tool as AnnotKind) : null);
  const visible = mode === 'read' && (!!kind || tool === 'eraser');
  const st: Style | null = target ? styleOf(target) : kind ? styles[kind] : null;
  const fields = kind ? FIELDS[kind] : [];
  const placing = useAnnotUi((s) => s.placing);
  let hint = !target ? HINTS[tool as Tool] : undefined;
  if (!target && tool === 'stamp' && placing) {
    if (placing.mark === 'date') hint = 'Click where the date goes. It takes the size of the text next to it';
    else if (placing.mark) hint = 'Click each place to mark. The mark takes the size of the text next to it';
    else hint = `Click to place the ${placing.label.toLowerCase()}, or drag to set its size`;
  }
  const KindIcon = target ? annotIcon(target) : kind ? TOOL_DEFS[kind].icon : null;
  const kindLabel = target ? labelOf(target) : kind ? TOOL_DEFS[kind].label : '';

  // Placement: pinned at the bottom centre of the reading area (.mat), over the page, so
  // the layout never moves and the bar never jumps. Its slot is BAR_BOTTOM..BAR_BOTTOM +
  // BAR_HEIGHT px above the reading area's bottom edge (14..54 px); any other floating
  // bar of the reading view (Read aloud, mode pills) stacks above it from STACK_ABOVE
  // (64 px) up. When the bar would hide what is selected or being typed, the view
  // scrolls by the few pixels needed instead.
  useLayoutEffect(() => {
    if (!visible) return;
    const place = () => {
      const mat = document.querySelector('.mat');
      const el = bar.current;
      if (!mat || !el) return;
      const r = mat.getBoundingClientRect();
      const w = el.offsetWidth;
      const left = Math.max(r.left + 8, r.left + (r.width - w) / 2);
      setPos({ left, bottom: Math.max(0, window.innerHeight - r.bottom) + BAR_BOTTOM });
    };
    place();
    const mat = document.querySelector('.mat');
    const ro = new ResizeObserver(place);
    if (mat) ro.observe(mat);
    if (bar.current) ro.observe(bar.current);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [visible, kind, fields.length, hint]);

  // Keep what is selected or being typed clear of the bar: scroll it up just enough
  // (never so far that its top leaves the view).
  useEffect(() => {
    if (!visible || (!selAnnot && !editing)) return;
    const frame = requestAnimationFrame(() => {
      const mat = document.querySelector('.mat');
      const b = bar.current?.getBoundingClientRect();
      if (!mat || !b) return;
      const roof = mat.getBoundingClientRect().top + 8;
      let need = 0;
      for (const s of document.querySelectorAll('[data-annot-sel], .ann-frame.is-sel, .ann-frame.is-editing, .ann-popup, .annots .sel, .marks .sel')) {
        const r = s.getBoundingClientRect();
        if (r.right < b.left - 8 || r.left > b.right + 8 || r.bottom < b.top - 8 || r.top > b.bottom) continue;
        need = Math.max(need, Math.min(r.bottom - (b.top - 12), r.top - roof));
      }
      if (need > 0) mat.scrollBy({ top: Math.ceil(need), behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, selAnnot, editing]);

  // close an open list on a click elsewhere or Esc
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(null);
      }
    };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);

  useEffect(() => setOpen(null), [kind, target?.id]);

  if (!visible) return null;

  const set = (patch: Partial<Style>) => {
    applyStyle(patch);
    setOpen(null);
  };
  const textual = kind === 'text' || kind === 'callout';
  const pop = (f: Field) => ({ open: open === f, setOpen: (v: boolean) => setOpen(v ? f : null), below: false });

  const node = (
    <div
      ref={bar}
      className={`annot-bar${under ? ' is-under' : ''}`}
      role="toolbar"
      aria-label={target ? 'Annotation properties' : `${TOOL_DEFS[(kind ?? tool) as Tool]?.label ?? ''} settings`}
      style={pos ?? { visibility: 'hidden' }}
    >
      {KindIcon && (
        <span className="ann-bar-kind" title={kindLabel}>
          <KindIcon size={16} aria-hidden />
        </span>
      )}
      {hint && <span className="ann-bar-hint">{hint}</span>}
      {st && fields.includes('color') && (
        <span className="ann-bar-swatches" role="group" aria-label={textual ? 'Text colour' : 'Colour'}>
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className="swatch"
              style={{ background: c }}
              aria-pressed={st.color === c}
              aria-label={`${textual ? 'Text colour' : 'Colour'} ${c}`}
              title={textual ? 'Text colour' : 'Colour'}
              {...keepFocus}
              onClick={() => set({ color: c })}
            />
          ))}
        </span>
      )}
      {st && fields.includes('size') && (
        <Pop label="Size" value={<b>{fmt(st.size)} pt</b>} {...pop('size')}>
          <Options values={SIZES} value={st.size} show={(v) => `${v} pt`} pick={(v) => set({ size: v })} />
        </Pop>
      )}
      {st && fields.includes('width') && (
        <Pop
          label={textual ? 'Border' : 'Width'}
          value={<b>{textual && st.width === 0 ? 'None' : `${fmt(st.width)} pt`}</b>}
          {...pop('width')}
        >
          <Options
            values={textual ? [0, ...WIDTHS.slice(0, 6)] : WIDTHS}
            value={st.width}
            show={(v) => (v === 0 ? 'None' : `${fmt(v)} pt`)}
            pick={(v) => set({ width: v })}
          />
        </Pop>
      )}
      {st && fields.includes('fill') && (FILLABLE as string[]).includes(kind!) && (
        <Pop
          label="Fill"
          value={<span className={`ann-fill-chip${st.fill ? '' : ' none'}`} style={{ background: st.fill ?? undefined }} aria-label={st.fill ? st.fill : 'No fill'} />}
          wide
          {...pop('fill')}
        >
          <span className="ann-fill-grid">
            {FILLS.map((c) => (
              <button
                key={c}
                type="button"
                role="option"
                className="swatch"
                style={{ background: c }}
                aria-selected={st.fill === c}
                aria-pressed={st.fill === c}
                aria-label={`Fill ${c}`}
                onClick={() => set({ fill: c })}
              />
            ))}
          </span>
          <button type="button" role="option" className="ann-opt" aria-selected={!st.fill} onClick={() => set({ fill: null })}>
            No fill
          </button>
        </Pop>
      )}
      {st && fields.includes('opacity') && (
        <Pop label="Opacity" value={<b>{Math.round(st.opacity * 100)} %</b>} {...pop('opacity')}>
          <Options values={OPACITIES} value={st.opacity} show={(v) => `${Math.round(v * 100)} %`} pick={(v) => set({ opacity: v })} />
        </Pop>
      )}
      {selected && !editing && (selected.kind === 'text' || selected.kind === 'callout' || selected.kind === 'note') && (
        <>
          <span className="sep" />
          <button type="button" className="ann-bar-btn" onClick={() => startEditing(selected, false)} title="Edit text (double-click)">
            Edit text
          </button>
        </>
      )}
      {target && (editing ? !editing.isNew : true) && (
        <>
          <span className="sep" />
          <button
            type="button"
            className="icon-btn ann-bar-delete"
            aria-label="Delete annotation"
            title="Delete annotation (Delete)"
            {...keepFocus}
            onClick={() => {
              const s = useStore.getState();
              useAnnotUi.setState({ editing: null });
              s.removeAnnot(target.id);
            }}
          >
            <Trash2 size={17} aria-hidden />
          </button>
        </>
      )}
    </div>
  );
  return createPortal(node, document.body);
}
