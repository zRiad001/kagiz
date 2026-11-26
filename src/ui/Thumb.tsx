import { memo, useEffect, useRef, useState } from 'react';
import type { PDFPageProxy } from 'pdfjs-dist';
import { getSource, pageSize, type PageRef } from '../doc';
import { freeCanvases, useAwake } from './awake';

type RenderTask = ReturnType<PDFPageProxy['render']>;

/**
 * Small page image. Drawn only while it is near the visible area and given back when
 * it scrolls far away or the window is hidden, so a thousand-page document holds a
 * screenful of thumbnails, not a thousand.
 */
export const Thumb = memo(function Thumb({ page, width }: { page: PageRef; width: number }) {
  const holder = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const awake = useAwake((s) => s.awake);
  const [w, h] = pageSize(page);
  const height = Math.round((width * h) / w);

  useEffect(() => {
    const io = new IntersectionObserver((es) => setNear(es[es.length - 1].isIntersecting), { rootMargin: '600px' });
    io.observe(holder.current!);
    return () => io.disconnect();
  }, []);

  const wanted = near && awake;
  useEffect(() => {
    const el = holder.current;
    if (!wanted) {
      freeCanvases(el);
      return;
    }
    let cancelled = false;
    let task: RenderTask | null = null;
    (async () => {
      const proxy = await getSource(page.srcId).pdf.getPage(page.index + 1);
      if (cancelled) return;
      // thumbnails are tiny on screen: 1.5 device pixels per pixel is as sharp as they need to be
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const vp = proxy.getViewport({ scale: (width / w) * dpr, rotation: (proxy.rotate + page.rot) % 360 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      task = proxy.render({ canvas, canvasContext: canvas.getContext('2d', { alpha: false })!, viewport: vp });
      await task.promise;
      if (cancelled) {
        canvas.width = canvas.height = 0;
        return;
      }
      freeCanvases(el);
      el?.append(canvas);
    })().catch(() => {});
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [wanted, page.srcId, page.index, page.rot, width, w]);

  // on unmount, hand the bitmap back straight away
  useEffect(() => {
    const el = holder.current;
    return () => freeCanvases(el);
  }, []);

  return <div ref={holder} className="thumb-paper" style={{ width, height }} />;
});
