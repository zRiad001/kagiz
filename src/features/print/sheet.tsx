// The layout of one printed sheet. The same component draws the preview in the
// dialog (1 mm = a fraction of a pixel) and the real print sheets (1 mm = 1mm).
import type { CSSProperties } from 'react';

export interface PrintOptions {
  pages: 'all' | 'current' | 'range';
  range: string;
  perSheet: 1 | 2 | 4;
  scale: 'fit' | 'actual';
  orientation: 'auto' | 'portrait' | 'landscape';
  paper: PaperId;
  annotations: boolean;
}

export type PaperId = 'a4' | 'letter' | 'legal' | 'a3' | 'a5';

/** Portrait size in millimetres. */
export const PAPERS: Record<PaperId, { label: string; w: number; h: number }> = {
  a4: { label: 'A4 (210 × 297 mm)', w: 210, h: 297 },
  letter: { label: 'Letter (216 × 279 mm)', w: 215.9, h: 279.4 },
  legal: { label: 'Legal (216 × 356 mm)', w: 215.9, h: 355.6 },
  a3: { label: 'A3 (297 × 420 mm)', w: 297, h: 420 },
  a5: { label: 'A5 (148 × 210 mm)', w: 148, h: 210 },
};

export interface SheetImage {
  url: string;
  /** page size in points as shown on screen (rotation applied) */
  wPt: number;
  hPt: number;
}

export interface SheetPlan {
  wMm: number;
  hMm: number;
  landscape: boolean;
  images: SheetImage[];
}

const PT_TO_MM = 25.4 / 72;

/** Cuts the pages into sheets of `perSheet` and decides each sheet's orientation and size. */
export function planSheets(images: SheetImage[], o: Pick<PrintOptions, 'perSheet' | 'orientation' | 'paper'>): SheetPlan[] {
  const paper = PAPERS[o.paper];
  const sheets: SheetPlan[] = [];
  for (let i = 0; i < images.length; i += o.perSheet) {
    const group = images.slice(i, i + o.perSheet);
    const first = group[0];
    const wide = first.wPt > first.hPt;
    let landscape: boolean;
    if (o.orientation !== 'auto') landscape = o.orientation === 'landscape';
    else if (o.perSheet === 2) landscape = !wide; // two upright pages sit side by side
    else landscape = wide;
    sheets.push({ wMm: landscape ? paper.h : paper.w, hMm: landscape ? paper.w : paper.h, landscape, images: group });
  }
  return sheets;
}

/** Columns and rows for a sheet that holds `n` pages. */
function gridOf(n: number, landscape: boolean) {
  if (n === 1) return { cols: 1, rows: 1 };
  if (n === 2) return landscape ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
  return { cols: 2, rows: 2 };
}

type Mm = CSSProperties & { '--mm': string };

/**
 * One sheet. `mm` is the CSS length of one millimetre ('1mm' when printing).
 * `trim` makes the sheet a hair shorter than the paper: a sheet exactly as tall as
 * the paper can spill a rounding sliver onto an extra blank page.
 */
export function Sheet({ plan, perSheet, scale, mm, print }: { plan: SheetPlan; perSheet: number; scale: 'fit' | 'actual'; mm: string; print?: boolean }) {
  const { cols, rows } = gridOf(perSheet, plan.landscape);
  const actual = scale === 'actual' && perSheet === 1;
  const inset = perSheet === 1 ? (actual ? 0 : 4) : 8;
  const gap = perSheet === 1 ? 0 : 5;
  const style: Mm = {
    '--mm': mm,
    width: `calc(var(--mm) * ${plan.wMm})`,
    height: `calc(var(--mm) * ${plan.hMm - (print ? 0.5 : 0)})`,
    padding: `calc(var(--mm) * ${inset})`,
    gap: `calc(var(--mm) * ${gap})`,
    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
    gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
  };
  return (
    <section className={`print-sheet${print ? ' is-print' : ''}`} style={{ ...style, ...(print ? { page: plan.landscape ? 'kz-land' : 'kz-port' } : {}) } as CSSProperties}>
      {plan.images.map((im, i) => (
        <div className="print-cell" key={i}>
          {im.url && <img
            src={im.url}
            alt=""
            draggable={false}
            style={
              actual
                ? { width: `calc(var(--mm) * ${im.wPt * PT_TO_MM})`, height: `calc(var(--mm) * ${im.hPt * PT_TO_MM})`, maxWidth: 'none', maxHeight: 'none' }
                : undefined
            }
          />}
        </div>
      ))}
    </section>
  );
}
