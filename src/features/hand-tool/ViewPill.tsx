import { useLayoutEffect, useState, type ReactNode } from 'react';

/** A small bar centred at the top of the page area: which page tool is on, and how to leave it. */
export function ViewPill({ children }: { children: ReactNode }) {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = document.querySelector('.mat')?.getBoundingClientRect();
      if (r) setPos({ left: r.left + r.width / 2, top: r.top + 10 });
    };
    place();
    window.addEventListener('resize', place);
    const ro = new ResizeObserver(place);
    const mat = document.querySelector('.mat');
    if (mat) ro.observe(mat);
    return () => {
      window.removeEventListener('resize', place);
      ro.disconnect();
    };
  }, []);
  if (!pos) return null;
  return (
    <div className="view-pill" role="status" style={pos}>
      {children}
    </div>
  );
}
