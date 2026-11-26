// Link annotations in the file become clickable: links inside the document jump to
// their page, web links open in the browser (after asking, the first time).
import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { create } from 'zustand';
import type { Feature, PageLayerProps } from '../api';
import { confirmDialog, getSource, notify, openExternal, state, useStore } from '../app';
import { goToTarget, resolveDest } from '../outline/dest';
import './links.css';

interface Link {
  rect: { left: number; top: number; width: number; height: number };
  url?: string;
  dest?: unknown;
  /** named action: NextPage, PrevPage, FirstPage, LastPage */
  action?: string;
}

interface PdfAnnot {
  subtype?: string;
  rect?: number[];
  url?: string;
  unsafeUrl?: string;
  dest?: unknown;
  action?: string;
}

/* ---------- the hint in the corner, like a browser's status line ---------- */

const useHint = create<{ text: string | null }>(() => ({ text: null }));

function Hint() {
  const text = useHint((s) => s.text);
  const [pos, setPos] = useState<{ left: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!text) return;
    const mat = document.querySelector('.mat')?.getBoundingClientRect();
    setPos(mat ? { left: mat.left + 8, bottom: window.innerHeight - mat.bottom + 8 } : { left: 8, bottom: 40 });
  }, [text]);
  if (!text || !pos) return null;
  return (
    <div className="link-hint" style={pos} role="status">
      {text}
    </div>
  );
}

/* ---------- following a link ---------- */

let trusted = false;

async function openWeb(url: string) {
  if (!/^(https?:|mailto:)/i.test(url)) {
    notify('This link uses an address type Kagiz does not open.', 'error');
    return;
  }
  if (!trusted) {
    const ok = await confirmDialog({
      title: 'Open this link?',
      body: `It opens ${url} in your web browser. Kagiz will not ask again until you restart it.`,
      action: 'Open link',
    });
    if (!ok) return;
    trusted = true;
  }
  openExternal(url);
}

async function follow(link: Link, srcId: string) {
  const s = state();
  if (link.url) return openWeb(link.url);
  if (link.action) {
    const last = s.pages.length - 1;
    const to = { NextPage: s.current + 1, PrevPage: s.current - 1, FirstPage: 0, LastPage: last }[link.action];
    if (to !== undefined) s.goTo(Math.max(0, Math.min(last, to)));
    return;
  }
  if (link.dest) {
    const t = await resolveDest(getSource(srcId).pdf, srcId, link.dest);
    if (!t || !(await goToTarget(t))) notify('The page this link points to is no longer in the document.', 'error');
  }
}

function describe(link: Link): string {
  if (link.url) return link.url.replace(/^mailto:/i, 'Email ');
  if (link.action) return ({ NextPage: 'Next page', PrevPage: 'Previous page', FirstPage: 'First page', LastPage: 'Last page' } as Record<string, string>)[link.action] ?? 'Link';
  return 'Go to a place in this document';
}

/* ---------- the page layer ---------- */

function LinksLayer({ page, proxy, unit, scale }: PageLayerProps) {
  const tool = useStore((s) => s.tool);
  const [links, setLinks] = useState<Link[]>([]);
  const [labels, setLabels] = useState<Record<number, string>>({});

  useEffect(() => {
    let cancelled = false;
    proxy
      .getAnnotations({ intent: 'display' })
      .then((list: PdfAnnot[]) => {
        if (cancelled) return;
        const out: Link[] = [];
        for (const a of list) {
          if (a.subtype !== 'Link' || !a.rect) continue;
          const url = a.url ?? a.unsafeUrl;
          if (!url && !a.dest && !a.action) continue;
          const [x1, y1] = unit.convertToViewportPoint(a.rect[0], a.rect[1]);
          const [x2, y2] = unit.convertToViewportPoint(a.rect[2], a.rect[3]);
          out.push({
            rect: { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) },
            url: url ?? undefined,
            dest: a.dest,
            action: a.action,
          });
        }
        setLinks(out);
      })
      .catch(() => setLinks([]));
    return () => {
      cancelled = true;
    };
  }, [proxy, unit]);

  // Name the target page of internal links ("Go to page 4"), resolved once.
  useEffect(() => {
    let cancelled = false;
    const pdf = getSource(page.srcId).pdf;
    void Promise.all(
      links.map(async (l, i) => {
        if (!l.dest) return null;
        const t = await resolveDest(pdf, page.srcId, l.dest);
        const at = t ? state().pages.findIndex((p) => p.srcId === t.srcId && p.index === t.index) : -1;
        return [i, at >= 0 ? `Go to page ${at + 1}` : 'Page no longer in the document'] as const;
      }),
    ).then((pairs) => {
      if (!cancelled) setLabels(Object.fromEntries(pairs.filter((p): p is readonly [number, string] => !!p)));
    });
    return () => {
      cancelled = true;
    };
  }, [links, page.srcId]);

  useEffect(() => () => useHint.setState({ text: null }), []);

  if (!links.length) return null;
  const live = tool === 'select';

  return (
    <div className="page-layer links-layer">
      {links.map((l, i) => {
        const text = labels[i] ?? describe(l);
        const go = (e: ReactMouseEvent | ReactKeyboardEvent) => {
          e.preventDefault();
          e.stopPropagation();
          useHint.setState({ text: null });
          void follow(l, page.srcId);
        };
        return (
          <a
            key={i}
            className="pdf-link"
            href={l.url ?? '#'}
            role="link"
            aria-label={text}
            tabIndex={live ? 0 : -1}
            style={{
              left: l.rect.left * scale,
              top: l.rect.top * scale,
              width: l.rect.width * scale,
              height: l.rect.height * scale,
              pointerEvents: live ? 'auto' : 'none',
            }}
            onClick={go}
            onKeyDown={(e) => {
              if (e.key === 'Enter') go(e);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseEnter={() => useHint.setState({ text })}
            onMouseLeave={() => useHint.setState({ text: null })}
            onFocus={() => useHint.setState({ text })}
            onBlur={() => useHint.setState({ text: null })}
            draggable={false}
          />
        );
      })}
    </div>
  );
}

const feature: Feature = {
  id: 'links',
  pageLayers: [{ id: 'links', component: LinksLayer }],
  overlays: [Hint],
  onDocumentChange: () => useHint.setState({ text: null }),
};

export default feature;
