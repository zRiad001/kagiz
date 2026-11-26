// Real HTML controls over the form fields of one page. While a field shows the value
// from the file, its control is see-through and the page bitmap shows the field as the
// file draws it; once the user focuses or changes it, the control turns opaque so the
// stale painted value never shows through.
import { useEffect, useMemo, type CSSProperties, type KeyboardEvent } from 'react';
import { lazyComponent, type PageLayerProps } from '../api';
import { useStore } from '../app';
import { Check, ChevronDown } from 'lucide-react';
import {
  PREPARE_TOOL,
  autoFontPt,
  controlId,
  currentValue,
  focusable,
  isEmpty,
  moveFocus,
  scanSource,
  textInset,
  useForms,
  viewRect,
  type FieldMeta,
  type Val,
  type Widget,
} from './store';
import './forms.css';

// "Prepare a form" draws on this layer; its code loads when the tool is first picked.
const PrepareLayer = lazyComponent<PageLayerProps & { widgets: Widget[] }>(() => import('./Prepare').then((m) => m.PrepareLayer));

const INK = '#191d1c';

interface Box {
  style: CSSProperties;
  /** size of the control before rotation, CSS px */
  w: number;
  h: number;
}

function place(w: Widget, unit: PageLayerProps['unit'], scale: number): Box {
  const [x1, y1, x2, y2] = viewRect(unit, w.rect);
  const cx = ((x1 + x2) / 2) * scale;
  const cy = ((y1 + y2) / 2) * scale;
  const rw = Math.abs(w.rect[2] - w.rect[0]) * scale;
  const rh = Math.abs(w.rect[3] - w.rect[1]) * scale;
  const swap = ((w.rotation % 180) + 180) % 180 === 90;
  const bw = swap ? rh : rw;
  const bh = swap ? rw : rh;
  const deg = (((unit.rotation - w.rotation) % 360) + 360) % 360;
  return {
    w: bw,
    h: bh,
    style: { left: cx - bw / 2, top: cy - bh / 2, width: bw, height: bh, transform: deg ? `rotate(${deg}deg)` : undefined },
  };
}

function fontPx(w: Widget, boxH: number, scale: number) {
  if (w.fontSize > 0) {
    // the field's own /DA size; some writers store an oversized one, keep the text inside the box
    const cap = w.multiLine || w.kind === 'list' ? Math.max(12 * scale, boxH / 3) : boxH * 0.8;
    return Math.min(w.fontSize * scale, cap);
  }
  if (w.multiLine || w.kind === 'list') return 10 * scale;
  // automatic size: the same size the saved value is drawn at (pdfForm.ts)
  return autoFontPt(boxH / scale) * scale;
}

/** Size of a dropdown's chevron, CSS px. */
const chevronPx = (box: Box, scale: number) => Math.max(7, Math.min(box.h * 0.55, 11 * scale));

interface CtlProps {
  w: Widget;
  field: FieldMeta;
  srcId: string;
  pageKey: string;
  value: Val;
  box: Box;
  scale: number;
}

function Control({ w, field, srcId, pageKey, value, box, scale }: CtlProps) {
  const set = (v: Val) => useForms.getState().setValue(srcId, field.name, v);
  const id = controlId(pageKey, w.id);
  const common = {
    id,
    className: 'kf-c',
    'aria-label': w.label,
    title: w.label,
    'aria-required': w.required || undefined,
    'data-kf-name': field.name,
  };
  const fs = fontPx(w, box.h, scale);
  // the wrapper already insets by the border (up to 4 pt); the rest puts the text where the saved value is drawn
  const inset = Math.max(1, textInset(w.border) - Math.min(w.border, 4)) * scale;
  const text: CSSProperties = {
    fontSize: fs,
    ['--kf-color' as string]: w.color ?? undefined,
    textAlign: w.align === 1 ? 'center' : w.align === 2 ? 'right' : 'left',
    paddingInline: inset,
    ...(w.kind === 'combo' ? { paddingRight: inset + chevronPx(box, scale) + 2 * scale } : {}),
  };
  const str = Array.isArray(value) ? (value[0] ?? '') : value;

  switch (w.kind) {
    case 'text': {
      if (w.multiLine) {
        return (
          <textarea
            {...common}
            style={{ ...text, paddingBlock: 1.5 * scale, lineHeight: 1.16 }}
            value={str}
            maxLength={w.maxLen || undefined}
            spellCheck={false}
            onChange={(e) => set(e.target.value)}
          />
        );
      }
      let style = text;
      if (w.comb && w.maxLen > 0) {
        const cell = box.w / w.maxLen;
        style = {
          ...text,
          fontFamily: 'ui-monospace, Consolas, monospace',
          textAlign: 'left',
          letterSpacing: `calc(${cell}px - 1ch)`,
          paddingInline: `calc((${cell}px - 1ch) / 2) 0`,
          fontSize: Math.min(fs, cell * 1.4),
        };
      }
      return (
        <input
          {...common}
          type={w.password ? 'password' : 'text'}
          style={style}
          value={str}
          maxLength={w.maxLen || undefined}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => set(e.target.value)}
        />
      );
    }
    case 'check':
    case 'radio': {
      const on = str === w.onValue && str !== 'Off';
      const mark = Math.min(box.w, box.h) * 0.78;
      return (
        <>
          <input
            {...common}
            className={`kf-c kf-box${w.kind === 'radio' ? ' kf-radio' : ''}`}
            type={w.kind === 'radio' ? 'radio' : 'checkbox'}
            name={w.kind === 'radio' ? `kf:${srcId}:${field.name}` : undefined}
            value={w.onValue}
            checked={on}
            onChange={(e) => set(e.target.checked ? w.onValue : 'Off')}
          />
          <span className="kf-mark" aria-hidden>
            {on && (w.kind === 'radio' ? <i style={{ width: mark * 0.5, height: mark * 0.5 }} /> : <Check size={mark * 0.85} strokeWidth={3} color={w.color ?? INK} />)}
          </span>
        </>
      );
    }
    case 'combo': {
      const known = w.options.some((o) => o.value === str);
      if (w.editable) {
        const list = `${id}-list`;
        return (
          <>
            <input {...common} style={text} value={str} list={list} spellCheck={false} autoComplete="off" onChange={(e) => set(e.target.value)} />
            <datalist id={list}>
              {w.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </datalist>
          </>
        );
      }
      return (
        <select {...common} className="kf-c kf-select" style={text} value={known ? str : ''} onChange={(e) => set(e.target.value)}>
          {!known && <option value="" />}
          {w.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    case 'list': {
      const sel = Array.isArray(value) ? value : value ? [value] : [];
      return (
        <select
          {...common}
          className="kf-c kf-list"
          style={{ ...text, paddingInline: 0 }}
          multiple={w.multi}
          size={Math.max(2, w.options.length)}
          value={w.multi ? sel : (sel[0] ?? '')}
          onChange={(e) => set(Array.from(e.target.selectedOptions, (o) => o.value))}
        >
          {w.options.map((o) => (
            <option key={o.value} value={o.value} style={{ paddingInline: 2 * scale }}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    default:
      return null;
  }
}

export function FormLayer(props: PageLayerProps) {
  const { page, unit, scale } = props;
  const form = useForms((s) => s.forms[page.srcId]);
  const pending = useForms((s) => s.values[page.srcId]);
  const highlight = useForms((s) => s.highlight);
  const focusReq = useForms((s) => s.focusReq);
  const tool = useStore((s) => s.tool);

  useEffect(() => {
    void scanSource(page.srcId);
  }, [page.srcId]);

  const widgets = useMemo(() => form?.byPage.get(page.index) ?? [], [form, page.index]);

  // Tab from another page asked for a field on this one
  useEffect(() => {
    if (!focusReq || focusReq.key !== page.key) return;
    const el = document.getElementById(controlId(page.key, focusReq.id));
    if (el) {
      useForms.setState({ focusReq: null });
      el.focus();
    }
  }, [focusReq, page.key, widgets]);

  if (tool === PREPARE_TOOL) return <PrepareLayer {...props} widgets={widgets} />;
  if (!form || !widgets.length) return null;

  const live = tool === 'select';

  const onKey = (e: KeyboardEvent, w: Widget) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
    if (moveFocus(page.key, w, e.shiftKey ? -1 : 1)) e.preventDefault();
  };

  return (
    <div className={`page-layer kf-layer${highlight ? ' is-hl' : ''}${live ? '' : ' is-off'}`} style={{ color: INK }}>
      {widgets.map((w) => {
        const field = form.fields.get(w.name);
        if (!field) return null;
        const box = place(w, unit, scale);
        if (!focusable(w)) {
          // read-only fields stay as the file draws them; signature boxes only get the tint
          return w.kind === 'sig' && highlight ? <div key={w.id} className="kf-w kf-sig" style={box.style} aria-hidden /> : null;
        }
        const value = currentValue(page.srcId, field);
        const isPending = !!pending && field.name in pending;
        const cls = `kf-w kf-${w.kind}${isPending ? ' is-pending' : ''}${w.required && isEmpty(value) ? ' is-required' : ''}`;
        return (
          <div
            key={w.id}
            className={cls}
            // keep the field's own border visible: the control covers only what is inside it
            style={w.kind === 'check' || w.kind === 'radio' || w.comb ? box.style : { ...box.style, padding: Math.min(w.border, 4) * scale }}
            onKeyDown={(e) => onKey(e, w)}
          >
            <Control w={w} field={field} srcId={page.srcId} pageKey={page.key} value={value} box={box} scale={scale} />
            {w.kind === 'combo' && (
              <span className="kf-chev" style={{ right: textInset(w.border) * scale }} aria-hidden>
                <ChevronDown size={chevronPx(box, scale)} strokeWidth={2.25} />
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
