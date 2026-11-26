// Vector artwork for stamps and quick marks. Stamp lettering is turned into outlines
// (Noto Sans Bold), so a stamp is plain vector paths: crisp at any zoom, identical on
// screen and in the file, and independent of any font being present.
import fontkit from '@pdf-lib/fontkit';
import boldUrl from '@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf?url';
import type { Art, ArtPath } from '../../annot';

type FkFont = ReturnType<typeof fontkit.create>;

let bold: Promise<FkFont> | null = null;

function loadBold(): Promise<FkFont> {
  bold ??= fetch(boldUrl)
    .then((r) => {
      if (!r.ok) throw new Error('The stamp font could not be loaded.');
      return r.arrayBuffer();
    })
    .then((b) => fontkit.create(new Uint8Array(b)))
    .catch((e) => {
      bold = null;
      throw e;
    });
  return bold;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

const CMD: Record<string, string> = { moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C', closePath: 'Z' };

/** Outlines of one line of text with its left end of the baseline at (x, y), y up. */
function outline(font: FkFont, text: string, size: number, x: number, y: number, tracking: number): string {
  const run = font.layout(text);
  const k = size / font.unitsPerEm;
  let pen = 0;
  let d = '';
  run.glyphs.forEach((g, i) => {
    const pos = run.positions[i];
    const ox = x + (pen + pos.xOffset) * k;
    const oy = y + pos.yOffset * k;
    for (const c of (g.path as unknown as { commands: { command: string; args: number[] }[] }).commands) {
      d += CMD[c.command] + c.args.map((v, j) => r2(j % 2 ? oy + v * k : ox + v * k)).join(' ');
    }
    pen += pos.xAdvance + tracking * font.unitsPerEm;
  });
  return d;
}

function width(font: FkFont, text: string, size: number, tracking: number): number {
  const run = font.layout(text);
  const adv = run.positions.reduce((t, p) => t + p.xAdvance, 0);
  return ((adv + tracking * font.unitsPerEm * Math.max(0, run.glyphs.length - 1)) * size) / font.unitsPerEm;
}

/** A rounded rectangle outline, y up. */
function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  const k = 0.5523 * r;
  const P = (a: number, b: number) => `${r2(a)} ${r2(b)}`;
  return (
    `M${P(x + r, y)}L${P(x + w - r, y)}C${P(x + w - r + k, y)} ${P(x + w, y + r - k)} ${P(x + w, y + r)}` +
    `L${P(x + w, y + h - r)}C${P(x + w, y + h - r + k)} ${P(x + w - r + k, y + h)} ${P(x + w - r, y + h)}` +
    `L${P(x + r, y + h)}C${P(x + r - k, y + h)} ${P(x, y + h - r + k)} ${P(x, y + h - r)}` +
    `L${P(x, y + r)}C${P(x, y + r - k)} ${P(x + r - k, y)} ${P(x + r, y)}Z`
  );
}

export interface StampSpec {
  /** main line, shown in capitals */
  title: string;
  /** optional smaller second line */
  sub?: string;
  color: string;
  /** 'tag': a filled flag pointing left, light lettering */
  shape?: 'box' | 'tag';
}

/** Builds a stamp: lettering inside a double rounded border (or a flag), in points. */
export async function stampArt(spec: StampSpec): Promise<Art> {
  const font = await loadBold();
  const upm = font.unitsPerEm;
  const cap = (font.capHeight || upm * 0.714) / upm;
  const title = spec.title.trim().toLocaleUpperCase() || ' ';
  const sub = spec.sub?.trim().toLocaleUpperCase();
  const tSize = 21;
  const sSize = 8.5;
  const tTrack = 0.06;
  const sTrack = 0.08;
  const gap = 4.5;
  const padY = 9.5;
  const tw = width(font, title, tSize, tTrack);
  const sw = sub ? width(font, sub, sSize, sTrack) : 0;
  const contentH = cap * tSize + (sub ? gap + cap * sSize : 0);
  const h = r2(padY * 2 + contentH);
  const paths: ArtPath[] = [];
  if (spec.shape === 'tag') {
    const tip = h * 0.42;
    const padX = 10;
    const w = r2(tip + padX * 0.6 + Math.max(tw, sw) + padX);
    paths.push({ d: `M0 ${r2(h / 2)}L${r2(tip)} ${h}L${w} ${h}L${w} 0L${r2(tip)} 0Z`, fill: spec.color });
    const textX = (wd: number) => tip + padX * 0.6 + (Math.max(tw, sw) - wd) / 2;
    const base = sub ? padY + cap * sSize + gap : padY;
    paths.push({ d: outline(font, title, tSize, textX(tw), base, tTrack), fill: '#ffffff' });
    if (sub) paths.push({ d: outline(font, sub, sSize, textX(sw), padY, sTrack), fill: '#ffffff' });
    return { w, h, paths };
  }
  const padX = 13;
  const w = r2(Math.max(tw, sw) + padX * 2);
  paths.push({ d: roundRect(1.3, 1.3, w - 2.6, h - 2.6, 6), stroke: spec.color, width: 2.6 });
  paths.push({ d: roundRect(4.6, 4.6, w - 9.2, h - 9.2, 3.2), stroke: spec.color, width: 0.8 });
  const base = sub ? padY + cap * sSize + gap : padY;
  paths.push({ d: outline(font, title, tSize, (w - tw) / 2, base, tTrack), fill: spec.color });
  if (sub) paths.push({ d: outline(font, sub, sSize, (w - sw) / 2, padY, sTrack), fill: spec.color });
  return { w, h, paths };
}

export const STAMP_COLORS = { green: '#1e7a3c', red: '#b3261e', blue: '#1f4fa8' };

/** Date and time as stamps print them: '25 Nov 2026' and '14:32'. */
export function stampDate(d = new Date()) {
  return {
    date: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
  };
}

export interface Preset {
  id: string;
  /** what lists and the comments panel call it */
  name: string;
  /** builds its spec now (the dynamic one reads the clock) */
  spec: () => StampSpec;
}

export const PRESETS: Preset[] = [
  { id: 'approved', name: 'Approved', spec: () => ({ title: 'Approved', color: STAMP_COLORS.green }) },
  { id: 'not-approved', name: 'Not approved', spec: () => ({ title: 'Not approved', color: STAMP_COLORS.red }) },
  { id: 'reviewed', name: 'Reviewed', spec: () => ({ title: 'Reviewed', color: STAMP_COLORS.green }) },
  { id: 'final', name: 'Final', spec: () => ({ title: 'Final', color: STAMP_COLORS.green }) },
  { id: 'draft', name: 'Draft', spec: () => ({ title: 'Draft', color: STAMP_COLORS.blue }) },
  { id: 'confidential', name: 'Confidential', spec: () => ({ title: 'Confidential', color: STAMP_COLORS.red }) },
  { id: 'void', name: 'Void', spec: () => ({ title: 'Void', color: STAMP_COLORS.red }) },
  { id: 'sign-here', name: 'Sign here', spec: () => ({ title: 'Sign here', color: STAMP_COLORS.blue, shape: 'tag' }) },
  {
    id: 'date-time',
    name: 'Date and time',
    spec: () => {
      const { date, time } = stampDate();
      return { title: date, sub: time, color: STAMP_COLORS.blue };
    },
  },
];

/* ---------- quick marks of Fill and sign (20 x 20, y up) ---------- */

const INK = '#191d1c';

export const MARK_ART: Record<'tick' | 'cross' | 'dot', Art> = {
  tick: { w: 20, h: 20, paths: [{ d: 'M3 10.5L8 4.5L17 16', stroke: INK, width: 2.6 }] },
  cross: { w: 20, h: 20, paths: [{ d: 'M4.5 4.5L15.5 15.5M15.5 4.5L4.5 15.5', stroke: INK, width: 2.4 }] },
  dot: {
    w: 20,
    h: 20,
    paths: [
      {
        d: 'M17 10C17 13.87 13.87 17 10 17C6.13 17 3 13.87 3 10C3 6.13 6.13 3 10 3C13.87 3 17 6.13 17 10Z',
        fill: INK,
      },
    ],
  },
};
