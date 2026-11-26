// Shared interface parts. Every dialog, menu and form control in the app is built
// from these, so spacing, button order and keyboard behaviour stay the same everywhere.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { LucideIcon } from 'lucide-react';
import { Check as CheckIcon, ChevronRight, X } from 'lucide-react';
import { create } from 'zustand';
import './kit.css';

/* ---------- buttons ---------- */

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'danger' | 'quiet';
  icon?: LucideIcon;
}

export function Button({ variant = 'default', icon: Icon, children, className = '', type = 'button', ...rest }: ButtonProps) {
  const cls = `btn${variant === 'primary' ? ' btn-primary' : ''}${variant === 'danger' ? ' btn-danger' : ''}${variant === 'quiet' ? ' btn-quiet' : ''} ${className}`;
  return (
    <button type={type} className={cls} {...rest}>
      {Icon && <Icon size={16} aria-hidden />}
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  /** required: read by screen readers and shown as the tooltip */
  label: string;
  pressed?: boolean;
  small?: boolean;
}

export function IconButton({ icon: Icon, label, pressed, small, className = '', ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      className={`icon-btn${small ? ' sm' : ''} ${className}`}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      {...rest}
    >
      <Icon size={small ? 15 : 18} aria-hidden />
    </button>
  );
}

/* ---------- form controls ---------- */

/** A labelled row. Put exactly one control inside. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <span className="field-control">{children}</span>
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function TextInput(props: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: 'text' | 'password';
  autoFocus?: boolean;
  invalid?: boolean;
  multiline?: boolean;
  rows?: number;
}) {
  const { value, onChange, multiline, invalid, rows = 3, ...rest } = props;
  if (multiline) {
    return (
      <textarea
        className="input"
        rows={rows}
        value={value}
        aria-invalid={invalid}
        placeholder={rest.placeholder}
        data-autofocus={rest.autoFocus || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  const { autoFocus, ...attrs } = rest;
  return (
    <input
      className="input"
      value={value}
      aria-invalid={invalid}
      data-autofocus={autoFocus || undefined}
      onChange={(e) => onChange(e.target.value)}
      {...attrs}
    />
  );
}

export function NumberInput(props: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** shown after the box: 'mm', '%', 'pt' */
  unit?: string;
}) {
  const { value, onChange, unit, min, max, step } = props;
  return (
    <span className="number">
      <input
        className="input"
        type="number"
        value={Number.isFinite(value) ? value : ''}
        min={min}
        max={max}
        // 'any' lets the user type decimals (19.5 mm); a missing step would make the browser reject them
        step={step ?? 'any'}
        onChange={(e) => {
          const v = e.target.valueAsNumber;
          if (Number.isFinite(v)) onChange(v);
        }}
      />
      {unit && <span className="number-unit">{unit}</span>}
    </span>
  );
}

export function Select<T extends string>(props: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <select className="input" value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
      {props.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Checkbox(props: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="check">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span className="check-box" aria-hidden>
        <CheckIcon size={12} strokeWidth={3} />
      </span>
      <span>
        {props.label}
        {props.hint && <span className="field-hint">{props.hint}</span>}
      </span>
    </label>
  );
}

/** Two to five mutually exclusive choices shown side by side. */
export function Segmented<T extends string>(props: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label: string;
}) {
  return (
    <span className="segmented" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={props.value === o.value}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </span>
  );
}

export function Slider(props: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number; label: string }) {
  return (
    <input
      className="slider"
      type="range"
      aria-label={props.label}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      value={props.value}
      onChange={(e) => props.onChange(e.target.valueAsNumber)}
    />
  );
}

export function Swatches(props: { value: string; onChange: (v: string) => void; colors: string[]; label: string }) {
  return (
    <span className="swatch-row" role="radiogroup" aria-label={props.label}>
      {props.colors.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          className="swatch"
          style={{ background: c }}
          aria-checked={props.value === c}
          aria-label={c}
          onClick={() => props.onChange(c)}
        />
      ))}
    </span>
  );
}

/**
 * Parses "1-3, 5, 8-" into zero-based page indexes. Returns null when the text
 * is not a valid range for a document with `count` pages. Empty text = all pages.
 */
export function parsePageRange(text: string, count: number): number[] | null {
  const t = text.trim();
  if (!t) return Array.from({ length: count }, (_, i) => i);
  const out = new Set<number>();
  for (const part of t.split(',')) {
    const m = part.trim().match(/^(\d+)?\s*(-)?\s*(\d+)?$/);
    if (!m || (!m[1] && !m[3])) return null;
    const a = m[1] ? parseInt(m[1], 10) : 1;
    const b = m[2] ? (m[3] ? parseInt(m[3], 10) : count) : a;
    if (a < 1 || b < a || b > count) return null;
    for (let i = a; i <= b; i++) out.add(i - 1);
  }
  return [...out].sort((x, y) => x - y);
}

/* ---------- dialogs ---------- */

interface Open {
  id: number;
  render: (close: (result?: unknown) => void) => ReactNode;
  resolve: (result: unknown) => void;
}

const useDialogs = create<{ stack: Open[] }>(() => ({ stack: [] }));
let dialogSeq = 0;

/**
 * Shows a modal dialog and resolves with whatever is passed to `close`
 * (undefined when the user dismisses it).
 *
 *   const result = await openDialog<Options>((close) => <MyDialog onDone={close} />);
 */
export function openDialog<T>(render: (close: (result?: T) => void) => ReactNode): Promise<T | undefined> {
  return new Promise((resolve) => {
    useDialogs.setState((s) => ({
      stack: [
        ...s.stack,
        { id: ++dialogSeq, render: render as Open['render'], resolve: resolve as (r: unknown) => void },
      ],
    }));
  });
}

/** Mount once at the app root. */
export function DialogHost() {
  const stack = useDialogs((s) => s.stack);
  return (
    <>
      {stack.map((d) => (
        <div key={d.id}>
          {d.render((result) => {
            useDialogs.setState((s) => ({ stack: s.stack.filter((x) => x.id !== d.id) }));
            d.resolve(result);
          })}
        </div>
      ))}
    </>
  );
}

/**
 * The frame of every dialog.
 * Button order follows Windows: the action button first, Cancel last, both on the right.
 * `footerStart` is for a rarely used extra action (Reset, Remove) on the left.
 * Enter triggers onSubmit; Esc and the X call onClose.
 */
export function Dialog(props: {
  title: string;
  onClose: () => void;
  onSubmit?: () => void;
  /** label of the action button: the verb of the title, e.g. "Add watermark" */
  submitLabel?: string;
  submitDisabled?: boolean;
  danger?: boolean;
  cancelLabel?: string;
  footerStart?: ReactNode;
  width?: number;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    if (el.open) return;
    el.showModal();
    // showModal() focuses the first focusable element, which is the close button:
    // Enter would then close the dialog. Start in the field the user will type in,
    // or on the action button when there is nothing to type.
    // - a dangerous question starts on Cancel, so a stray Enter never destroys anything;
    // - otherwise the field the user will type in (a dropdown does not count: Enter
    //   would open it), else the action button, else Cancel. Never the X.
    const cancel = el.querySelector<HTMLElement>('.dialog-foot .btn:last-child');
    const first = props.danger
      ? cancel
      : (el.querySelector<HTMLElement>('[data-autofocus]') ??
        el.querySelector<HTMLElement>('.dialog-body :is(input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea):not(:disabled)') ??
        el.querySelector<HTMLElement>('button[type=submit]:not(:disabled)') ??
        cancel);
    first?.focus();
    if (first instanceof HTMLInputElement && first.type !== 'number') first.select();
  }, []);
  return (
    <dialog
      ref={ref}
      className="dialog"
      style={{ width: props.width ?? 460 } as CSSProperties}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
    >
      <form
        // each dialog validates its own fields and disables the action button; no browser bubbles
        noValidate
        onKeyDown={(e) => {
          // Enter means "do it" wherever the focus is, except where it has a job of its own
          // (a multi-line box, a button being pressed, an open list).
          if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
          const t = e.target as HTMLElement;
          const inChoice = t instanceof HTMLSelectElement || !!t.closest('.segmented, .swatch-row, .check') || (t instanceof HTMLInputElement && (t.type === 'checkbox' || t.type === 'radio' || t.type === 'range'));
          if (!inChoice || !props.onSubmit || props.submitDisabled) return;
          e.preventDefault();
          e.currentTarget.requestSubmit();
        }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!props.submitDisabled) props.onSubmit?.();
        }}
      >
        <header className="dialog-head">
          <h2>{props.title}</h2>
          <IconButton icon={X} label="Close" small onClick={props.onClose} />
        </header>
        <div className="dialog-body">{props.children}</div>
        <footer className="dialog-foot">
          <span className="dialog-foot-start">{props.footerStart}</span>
          {props.onSubmit && (
            <Button type="submit" variant={props.danger ? 'danger' : 'primary'} disabled={props.submitDisabled}>
              {props.submitLabel ?? 'OK'}
            </Button>
          )}
          <Button onClick={props.onClose}>{props.cancelLabel ?? (props.onSubmit ? 'Cancel' : 'Close')}</Button>
        </footer>
      </form>
    </dialog>
  );
}

/** A yes/no question. Resolves true only when the action button is used. */
export async function confirmDialog(q: { title: string; body?: string; action: string; danger?: boolean }): Promise<boolean> {
  const ok = await openDialog<boolean>((close) => (
    <Dialog title={q.title} onClose={() => close(false)} onSubmit={() => close(true)} submitLabel={q.action} danger={q.danger} width={400}>
      {q.body && <p className="dialog-text">{q.body}</p>}
    </Dialog>
  ));
  return ok === true;
}

/**
 * "Save your changes?" with three ways out. Resolves 'save', 'discard' or 'cancel'.
 * Save is the action button and has the focus; Esc and the X mean cancel.
 */
export async function saveChangesDialog(q: { title: string; body: string; discard: string }): Promise<'save' | 'discard' | 'cancel'> {
  const res = await openDialog<'save' | 'discard'>((close) => (
    <Dialog
      title={q.title}
      onClose={() => close()}
      onSubmit={() => close('save')}
      submitLabel="Save"
      width={420}
      footerStart={
        <Button variant="danger" onClick={() => close('discard')}>
          {q.discard}
        </Button>
      }
    >
      <p className="dialog-text">{q.body}</p>
    </Dialog>
  ));
  return res ?? 'cancel';
}

/** Asks for one line of text. Resolves null when cancelled. */
export async function promptDialog(q: {
  title: string;
  label: string;
  action: string;
  initial?: string;
  password?: boolean;
  hint?: string;
}): Promise<string | null> {
  function Body({ close }: { close: (v?: string | null) => void }) {
    const [v, setV] = useState(q.initial ?? '');
    return (
      <Dialog title={q.title} onClose={() => close(null)} onSubmit={() => close(v)} submitLabel={q.action} width={400}>
        <Field label={q.label} hint={q.hint}>
          <TextInput value={v} onChange={setV} type={q.password ? 'password' : 'text'} autoFocus />
        </Field>
      </Dialog>
    );
  }
  const res = await openDialog<string | null>((close) => <Body close={close} />);
  return res ?? null;
}

/* ---------- menus ---------- */

export type MenuItem =
  | { label: string; icon?: LucideIcon; shortcut?: string; danger?: boolean; disabled?: boolean; checked?: boolean; run: () => void }
  /** opens a second list beside the menu (one level only) */
  | { label: string; icon?: LucideIcon; submenu: MenuItem[] }
  | 'separator'
  | { heading: string };

interface MenuState {
  items: MenuItem[];
  x: number;
  y: number;
  /** align the menu's right edge to x instead of its left */
  right?: boolean;
  /** top edge of the element the menu hangs from (dropdowns only) */
  anchorTop?: number;
  /** the element the menu hangs from */
  anchor?: Element;
}

const useMenu = create<{ menu: MenuState | null }>(() => ({ menu: null }));

// A second click on a menu button must close its menu: the click that follows the
// closing pointerdown would otherwise open it again.
let lastClosed: { anchor: Element | undefined; at: number } = { anchor: undefined, at: 0 };

/** Opens a menu under an element (dropdown) or at a point (context menu). */
export function openMenu(at: Element | { x: number; y: number }, items: MenuItem[], align: 'left' | 'right' = 'left') {
  if (at instanceof Element) {
    if (lastClosed.anchor === at && performance.now() - lastClosed.at < 400) return;
    const r = at.getBoundingClientRect();
    useMenu.setState({ menu: { items, x: align === 'right' ? r.right : r.left, y: r.bottom + 4, right: align === 'right', anchorTop: r.top, anchor: at } });
  } else {
    useMenu.setState({ menu: { items, x: at.x, y: at.y } });
  }
}

export function closeMenu() {
  const open = useMenu.getState().menu;
  if (!open) return;
  lastClosed = { anchor: open.anchor, at: performance.now() };
  useMenu.setState({ menu: null });
}

function MenuList(props: { items: MenuItem[]; onSub?: (index: number, el: HTMLElement) => void; onPlain?: () => void; openSub?: number }) {
  return (
    <>
      {props.items.map((it, i) => {
        if (it === 'separator') return <div key={i} className="menu-sep" role="separator" />;
        if ('heading' in it) {
          return (
            <div key={i} className="menu-heading">
              {it.heading}
            </div>
          );
        }
        const Icon = it.icon;
        if ('submenu' in it) {
          return (
            <button
              key={i}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={props.openSub === i}
              className={`menu-item has-sub${props.openSub === i ? ' is-open' : ''}`}
              data-sub={i}
              onMouseEnter={(e) => props.onSub?.(i, e.currentTarget)}
              onClick={(e) => props.onSub?.(i, e.currentTarget)}
            >
              <span className="menu-icon">{Icon ? <Icon size={15} aria-hidden /> : null}</span>
              <span className="menu-label">{it.label}</span>
              <ChevronRight size={14} aria-hidden />
            </button>
          );
        }
        return (
          <button
            key={i}
            type="button"
            role="menuitem"
            className={`menu-item${it.danger ? ' is-danger' : ''}`}
            disabled={it.disabled}
            onMouseEnter={props.onPlain}
            onClick={() => {
              closeMenu();
              it.run();
            }}
          >
            <span className="menu-icon">{it.checked ? <CheckIcon size={15} aria-hidden /> : Icon ? <Icon size={15} aria-hidden /> : null}</span>
            <span className="menu-label">{it.label}</span>
            {it.shortcut && <kbd>{it.shortcut}</kbd>}
          </button>
        );
      })}
    </>
  );
}

/** Mount once at the app root. */
export function MenuHost() {
  const menu = useMenu((s) => s.menu);
  const ref = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({});
  /** the open second-level list: which item it belongs to and where that item is */
  const [sub, setSub] = useState<{ index: number; rect: DOMRect; focus: boolean } | null>(null);
  const [subPos, setSubPos] = useState<CSSProperties>({ visibility: 'hidden' });

  useLayoutEffect(() => {
    setSub(null);
    if (!menu || !ref.current) return;
    const el = ref.current;
    const w = el.offsetWidth;
    const h = el.scrollHeight + 2;
    let left = menu.right ? menu.x - w : menu.x;
    let top = menu.y;
    let maxHeight: number | undefined;
    left = Math.max(6, Math.min(left, window.innerWidth - w - 6));
    if (menu.anchorTop !== undefined) {
      // A dropdown opens under its button, or above it when there is more room there;
      // when it is too long for either side it scrolls instead of covering the button.
      const below = window.innerHeight - menu.y - 6;
      const above = menu.anchorTop - 10;
      if (h > below && above > below) {
        maxHeight = above;
        top = Math.max(6, menu.anchorTop - 4 - Math.min(h, above));
      } else if (h > below) {
        maxHeight = below;
      }
    } else if (top + h > window.innerHeight - 6) {
      top = Math.max(6, window.innerHeight - h - 6);
    }
    setPos({ left, top, maxHeight });
    (el.querySelector('button:not(:disabled)') as HTMLElement | null)?.focus();
  }, [menu]);

  // Place the second-level list beside its item: to the right, or to the left when there is no room.
  useLayoutEffect(() => {
    const el = subRef.current;
    if (!sub || !el) return;
    const w = el.offsetWidth;
    const h = el.scrollHeight + 2;
    let left = sub.rect.right - 2;
    if (left + w > window.innerWidth - 6) left = Math.max(6, sub.rect.left - w + 2);
    const room = window.innerHeight - 12;
    const top = Math.max(6, Math.min(sub.rect.top - 5, window.innerHeight - 6 - Math.min(h, room)));
    setSubPos({ left, top, maxHeight: room });
    if (sub.focus) (el.querySelector('button:not(:disabled)') as HTMLElement | null)?.focus();
  }, [sub]);

  useEffect(() => {
    if (!menu) return;
    const inside = (n: Node | null) => !!n && (!!ref.current?.contains(n) || !!subRef.current?.contains(n));
    const away = (e: Event) => {
      if (!inside(e.target as Node)) closeMenu();
    };
    const key = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const inSub = !!active && !!subRef.current?.contains(active);
      if (e.key === 'Escape' || (e.key === 'ArrowLeft' && inSub)) {
        e.preventDefault();
        if (inSub) {
          // back to the item the list belongs to
          const parent = ref.current?.querySelector<HTMLElement>('.menu-item.is-open');
          setSub(null);
          parent?.focus();
        } else {
          closeMenu();
        }
        return;
      }
      if (e.key === 'ArrowRight' && active?.dataset.sub !== undefined) {
        e.preventDefault();
        setSub({ index: Number(active.dataset.sub), rect: active.getBoundingClientRect(), focus: true });
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const list = inSub ? subRef.current : ref.current;
      const items = Array.from(list?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
      const i = items.indexOf(active as HTMLElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('blur', closeMenu);
    window.addEventListener('resize', closeMenu);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', closeMenu);
      window.removeEventListener('resize', closeMenu);
    };
  }, [menu]);

  if (!menu) return null;
  const parent = sub ? menu.items[sub.index] : null;
  const subItems = parent && typeof parent === 'object' && 'submenu' in parent ? parent.submenu : null;
  return (
    <>
      <div ref={ref} className="menu" role="menu" style={pos}>
        <MenuList
          items={menu.items}
          openSub={sub?.index}
          onSub={(index, el) => setSub((s) => (s?.index === index ? s : { index, rect: el.getBoundingClientRect(), focus: false }))}
          onPlain={() => setSub(null)}
        />
      </div>
      {subItems && (
        <div ref={subRef} className="menu" role="menu" style={subPos}>
          <MenuList items={subItems} />
        </div>
      )}
    </>
  );
}
