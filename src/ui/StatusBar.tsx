import { useEffect, useState } from 'react';
import { ChevronDown, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Minus, MoveHorizontal, Plus, Square } from 'lucide-react';
import { describeSize } from '../doc';
import { useStore, useT } from '../store';
import { LAYOUTS, useView, type Layout } from '../features/view-modes/store';
import { openMenu, type MenuItem } from './kit';
import { rowsFor } from './Viewer';
import './viewer.css';

const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];
const PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 8];

/** Small drawings of the four page layouts (sheets as outlined rectangles). */
export function LayoutIcon({ layout, size = 16 }: { layout: Layout; size?: number }) {
  const sheet = (x: number, y: number, w: number, h: number) => <rect x={x} y={y} width={w} height={h} rx={0.8} />;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.3} aria-hidden>
      {layout === 'single' && (
        <>
          {sheet(4.5, 1, 7, 6)}
          {sheet(4.5, 9, 7, 6)}
        </>
      )}
      {layout === 'two' && (
        <>
          {sheet(1.5, 1, 6, 6)}
          {sheet(8.5, 1, 6, 6)}
          {sheet(1.5, 9, 6, 6)}
          {sheet(8.5, 9, 6, 6)}
        </>
      )}
      {layout === 'cover' && (
        <>
          {sheet(8.5, 1, 6, 6)}
          {sheet(1.5, 9, 6, 6)}
          {sheet(8.5, 9, 6, 6)}
        </>
      )}
      {layout === 'page' && sheet(3.5, 2, 9, 12)}
    </svg>
  );
}

function zoomMenu(): MenuItem[] {
  const s = useStore.getState();
  return [
    ...PRESETS.map((z) => ({
      label: `${Math.round(z * 100)}%`,
      checked: !s.fit && Math.abs(s.zoom - z) < 0.005,
      run: () => useStore.getState().setZoom(z),
    })),
    'separator' as const,
    { label: s.t('fitWidth'), icon: MoveHorizontal, shortcut: 'Ctrl+2', checked: s.fit === 'width', run: () => useStore.getState().setFit('width') },
    { label: s.t('fitPage'), icon: Square, shortcut: 'Ctrl+0', checked: s.fit === 'page', run: () => useStore.getState().setFit('page') },
    { label: 'Actual size', shortcut: 'Ctrl+1', run: () => useStore.getState().setZoom(1) },
  ];
}

/** Menus from the status bar open above it, right edges aligned, instead of being pushed over the button. */
function openUpwards(button: HTMLElement, items: MenuItem[]) {
  openMenu(button, items, 'right');
  requestAnimationFrame(() => {
    const menu = document.querySelector<HTMLElement>('.menu');
    if (!menu) return;
    const r = button.getBoundingClientRect();
    menu.style.top = `${Math.max(6, r.top - menu.offsetHeight - 4)}px`;
  });
}

export function StatusBar() {
  const t = useT();
  const pages = useStore((s) => s.pages);
  const current = useStore((s) => s.current);
  const zoom = useStore((s) => s.zoom);
  const fit = useStore((s) => s.fit);
  const mode = useStore((s) => s.mode);
  const busy = useStore((s) => s.busy);
  const layout = useView((s) => s.layout);
  const s = useStore.getState;
  const [draft, setDraft] = useState<string | null>(null);

  useEffect(() => setDraft(null), [current]);

  const page = pages[current];
  if (!page) return <footer className="status">{busy && <span className="status-busy">{busy}…</span>}</footer>;

  const size = describeSize(page);
  const last = pages.length - 1;
  const stepZoom = (dir: 1 | -1) => {
    const next = dir > 0 ? STEPS.find((z) => z > zoom + 0.005) : [...STEPS].reverse().find((z) => z < zoom - 0.005);
    if (next) s().setZoom(next);
  };
  const go = (i: number) => {
    if (mode !== 'read') s().setMode('read');
    s().goTo(i);
  };
  // In the two-page layouts "next" moves by a whole row.
  const stepPage = (dir: 1 | -1) => {
    const rows = rowsFor(layout, pages.length);
    const r = rows.findIndex((row) => row.includes(current));
    const next = rows[r + dir];
    if (next) go(next[0]);
  };

  return (
    <footer className={`status${mode === 'pages' ? ' is-organising' : ''}`}>
      <span className="status-size" title={`${size.format ? `${size.format}, ` : ''}${size.mm}`}>
        {size.format && <b>{size.format}</b>}
        <span className="status-mm">{size.mm}</span>
        {busy && <span className="status-busy">{busy}…</span>}
      </span>

      <span className="status-nav">
        <button className="icon-btn sm nav-edge" aria-label="First page" title="First page (Home)" disabled={current === 0} onClick={() => go(0)}>
          <ChevronFirst size={15} aria-hidden />
        </button>
        <button className="icon-btn sm" aria-label="Previous page" title="Previous page (Left arrow)" disabled={current === 0} onClick={() => stepPage(-1)}>
          <ChevronLeft size={15} aria-hidden />
        </button>
        <label className="status-page">
          <span className="sr">{t('page')}</span>
          <input
            inputMode="numeric"
            value={draft ?? String(current + 1)}
            title="Type a page number and press Enter"
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
            onBlur={() => setDraft(null)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setDraft(null);
                e.currentTarget.blur();
                return;
              }
              if (e.key !== 'Enter') return;
              const n = parseInt(draft ?? '', 10);
              if (n >= 1) go(n - 1);
              setDraft(null);
              e.currentTarget.blur();
            }}
          />
          <span aria-hidden>/ {pages.length}</span>
        </label>
        <button className="icon-btn sm" aria-label="Next page" title="Next page (Right arrow)" disabled={current >= last} onClick={() => stepPage(1)}>
          <ChevronRight size={15} aria-hidden />
        </button>
        <button className="icon-btn sm nav-edge" aria-label="Last page" title="Last page (End)" disabled={current >= last} onClick={() => go(last)}>
          <ChevronLast size={15} aria-hidden />
        </button>
      </span>

      <span className="status-right">
        <span className="status-layouts" role="radiogroup" aria-label="Page layout">
          {LAYOUTS.map((l) => (
            <button
              key={l.id}
              className="icon-btn sm"
              role="radio"
              aria-checked={layout === l.id}
              aria-pressed={layout === l.id}
              aria-label={l.title}
              title={l.title}
              onClick={() => useView.getState().setLayout(l.id)}
            >
              <LayoutIcon layout={l.id} size={15} />
            </button>
          ))}
        </span>
        <span className="status-zoom">
          <button className="icon-btn sm" aria-label={t('zoomOut')} title={`${t('zoomOut')} (Ctrl+-)`} onClick={() => stepZoom(-1)}>
            <Minus size={15} aria-hidden />
          </button>
          <button
            className="zoom-val"
            aria-haspopup="menu"
            aria-label={`Zoom ${Math.round(zoom * 100)}%, choose a zoom level`}
            title="Choose a zoom level"
            onClick={(e) => openUpwards(e.currentTarget, zoomMenu())}
          >
            {Math.round(zoom * 100)}%
            <ChevronDown size={12} aria-hidden />
          </button>
          <button className="icon-btn sm" aria-label={t('zoomIn')} title={`${t('zoomIn')} (Ctrl+=)`} onClick={() => stepZoom(1)}>
            <Plus size={15} aria-hidden />
          </button>
          <button className="icon-btn sm zoom-fit" aria-pressed={fit === 'width'} aria-label={t('fitWidth')} title={`${t('fitWidth')} (Ctrl+2)`} onClick={() => s().setFit('width')}>
            <MoveHorizontal size={15} aria-hidden />
          </button>
          <button className="icon-btn sm zoom-fit" aria-pressed={fit === 'page'} aria-label={t('fitPage')} title={`${t('fitPage')} (Ctrl+0)`} onClick={() => s().setFit('page')}>
            <Square size={14} aria-hidden />
          </button>
        </span>
      </span>
    </footer>
  );
}
