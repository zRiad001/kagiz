import type { PageLayerProps } from '../api';
import { useFr } from './store';
import './find-replace.css';

/** Marks the matches of the one-by-one mode on the page; the current one in highlighter yellow. */
export function FindReplaceLayer({ index, unit, scale }: PageLayerProps) {
  const step = useFr((s) => s.step);
  if (!step) return null;
  const mine = step.items.map((it, i) => ({ it, i })).filter(({ it, i }) => it.match.pageIndex === index && i >= step.cur);
  if (!mine.length) return null;
  const pts = (q: number[][]) =>
    q
      .map(([x, y]) => {
        const [vx, vy] = unit.convertToViewportPoint(x, y);
        return `${(vx * scale).toFixed(1)},${(vy * scale).toFixed(1)}`;
      })
      .join(' ');
  return (
    <svg className="page-layer fr-layer" aria-hidden>
      {mine.map(({ it, i }) => (
        <polygon key={it.match.id + i} points={pts(it.match.quad)} className={i === step.cur ? 'fr-cur' : 'fr-next'} />
      ))}
    </svg>
  );
}
