import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { PDFPageProxy } from 'pdfjs-dist';
import { getSource, tidySoon, type PageRef } from '../doc';
import { TextLayer } from '../engine/pdfjs';
import { useFeatures } from '../features/api';
import { AnnotLayer } from './AnnotLayer';
import { freeCanvases, useAwake } from './awake';

type Viewport = ReturnType<PDFPageProxy['getViewport']>;
type RenderTask = ReturnType<PDFPageProxy['render']>;

// The most pixels one page bitmap may have (x4 bytes each). Beyond this the page is
// drawn a little softer rather than taking hundreds of megabytes at very high zoom.
const MAX_PIXELS = 16_000_000;

interface Props {
  page: PageRef;
  /** position in the document, 0-based */
  index: number;
  /** CSS pixels per point */
  scale: number;
  style: CSSProperties;
  quads: number[][] | null;
  activeQuads: number[][] | null;
}

function rects(vp: Viewport, quads: number[][], k: number) {
  return quads.map((q) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < 8; i += 2) {
      const [x, y] = vp.convertToViewportPoint(q[i], q[i + 1]);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return { left: x0 * k, top: y0 * k, width: (x1 - x0) * k, height: (y1 - y0) * k };
  });
}

export const PageView = memo(function PageView({ page, index, scale, style, quads, activeQuads }: Props) {
  const feats = useFeatures((s) => s.features);
  const [proxy, setProxy] = useState<PDFPageProxy | null>(null);
  const paper = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [unit, setUnit] = useState<Viewport | null>(null); // viewport at 1x, for coordinate conversion
  // a window hidden for a while gives its page bitmaps back (see awake.ts)
  const awake = useAwake((s) => s.awake);

  useEffect(() => {
    if (!awake) {
      freeCanvases(paper.current);
      return;
    }
    let cancelled = false;
    let task: RenderTask | null = null;
    let layer: InstanceType<typeof TextLayer> | null = null;

    (async () => {
      const proxy = await getSource(page.srcId).pdf.getPage(page.index + 1);
      if (cancelled) return;
      setProxy(proxy);
      loaded.current = proxy;
      const rotation = (proxy.rotate + page.rot) % 360;
      const vp = proxy.getViewport({ scale, rotation });
      setUnit(proxy.getViewport({ scale: 1, rotation }));

      let dpr = Math.min(window.devicePixelRatio || 1, 2);
      const area = vp.width * vp.height * dpr * dpr;
      if (area > MAX_PIXELS) dpr *= Math.sqrt(MAX_PIXELS / area);

      // Draw into a fresh canvas every time and swap it in when ready: while zooming the
      // old bitmap stays stretched in place, so the sheet never flashes white.
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width * dpr));
      canvas.height = Math.max(1, Math.floor(vp.height * dpr));
      const ctx = canvas.getContext('2d', { alpha: false })!;
      task = proxy.render({
        canvas,
        canvasContext: ctx,
        viewport: vp,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      });
      await task.promise;
      if (cancelled) {
        canvas.width = canvas.height = 0;
        return;
      }
      freeCanvases(paper.current);
      paper.current?.append(canvas);

      const content = await proxy.getTextContent();
      if (cancelled || !text.current) return;
      text.current.replaceChildren();
      layer = new TextLayer({ textContentSource: content, container: text.current, viewport: vp });
      await layer.render();
    })().catch((e: Error) => {
      if (e?.name !== 'RenderingCancelledException' && e?.name !== 'AbortException') console.error(e);
    });

    return () => {
      cancelled = true;
      task?.cancel();
      layer?.cancel();
    };
  }, [page.srcId, page.index, page.rot, scale, awake]);

  // Leaving the screen (scrolled away, document closed): hand the bitmap back at once,
  // and let pdf.js forget the page's parsed drawing instructions and decoded images.
  // (Not after every draw: zooming redraws the same page and reuses them.)
  const loaded = useRef<PDFPageProxy | null>(null);
  useEffect(() => {
    const el = paper.current;
    return () => {
      freeCanvases(el);
      try {
        loaded.current?.cleanup();
        tidySoon();
      } catch {
        // the document itself may already be gone
      }
    };
  }, []);

  return (
    <div className="page" style={{ ...style, ['--total-scale-factor' as string]: scale }}>
      <div className="page-paper" ref={paper} />
      <div className="textLayer" ref={text} />
      {unit && quads && (
        <div className="hits" aria-hidden>
          {rects(unit, quads, scale).map((r, i) => (
            <i key={i} style={r} />
          ))}
          {activeQuads && rects(unit, activeQuads, scale).map((r, i) => <i key={`a${i}`} className="on" style={r} />)}
        </div>
      )}
      {unit && <AnnotLayer page={page} unit={unit} scale={scale} />}
      {unit &&
        proxy &&
        feats.flatMap((f) =>
          (f.pageLayers ?? []).map((L) => (
            <L.component key={L.id} page={page} index={index} proxy={proxy} unit={unit} scale={scale} />
          )),
        )}
    </div>
  );
});
