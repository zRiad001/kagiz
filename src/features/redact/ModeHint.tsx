import { useLayoutEffect, useRef, useState } from 'react';

/**
 * The one-line hint of a mode bar. It is the first thing to give way: when the bar
 * has no room for the whole sentence the hint is hidden (not cut), and the same
 * text stays available as the tooltip of the bar's title and of this element.
 */
export function ModeHint({ text, title }: { text: string; title?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [clipped, setClipped] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setClipped(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);

  return (
    <span ref={ref} className="mode-hint" data-clipped={clipped || undefined} title={title ?? text}>
      {text}
    </span>
  );
}
