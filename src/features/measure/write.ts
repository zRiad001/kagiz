// Writes measurements into the document as real PDF annotations (Line, PolyLine,
// Polygon) with an appearance stream that draws the shape and its value, plus the
// /Measure dictionary other editors use to recognise a measurement.
import { PDFHexString, PDFString, StandardFonts, type PDFDocument, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';
import { centroid, PT_PER, valueOf, type Unit } from './geometry';
import type { Measurement } from './store';

const n = (v: number) => String(Math.round(v * 100) / 100);
const INK: [number, number, number] = [0.1, 0.11, 0.11];
const SIZE = 9;

function measureDict(unit: Unit, ratio: number) {
  const perPt = ratio / PT_PER[unit];
  const fmt = (u: string, c: number) => ({ Type: 'NumberFormat', U: PDFString.of(u), C: c, D: 100 });
  return {
    Type: 'Measure',
    Subtype: 'RL',
    R: PDFString.of(`1 mm = ${+ratio.toPrecision(6)} mm`),
    X: [fmt(unit, perPt)],
    D: [fmt(unit, 1)],
    A: [fmt(`sq ${unit}`, 1)],
  };
}

export function writeMeasurements(doc: PDFDocument, page: PDFPage, list: Measurement[], font: PDFFont, unit: Unit, ratio: number) {
  const ctx = doc.context;
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const rad = (rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // directions on screen, expressed in user space (the page is shown turned by `rot`)
  const down = [sin, -cos];
  const stamp = PDFString.fromDate(new Date());

  for (const m of list) {
    const p = m.pts;
    const v = valueOf(m.kind, p, unit, ratio);
    const text = v.sub ? `${v.main}  (${v.sub})` : v.main;
    let ax: number;
    let ay: number;
    if (m.kind === 'area') [ax, ay] = centroid(p);
    else if (m.kind === 'distance') [ax, ay] = [(p[0] + p[2]) / 2, (p[1] + p[3]) / 2];
    else [ax, ay] = [p[p.length - 2] + down[0] * 14, p[p.length - 1] + down[1] * 14];

    const w = font.widthOfTextAtSize(text, SIZE);
    const bw = w + 6;
    const bh = SIZE + 5;
    const col = INK.map(n).join(' ');

    let path = '';
    for (let i = 0; i < p.length; i += 2) path += `${n(p[i])} ${n(p[i + 1])} ${i ? 'l' : 'm'} `;
    if (m.kind === 'area') path += 'h ';
    let ends = '';
    if (m.kind === 'distance') {
      const len = Math.hypot(p[2] - p[0], p[3] - p[1]) || 1;
      const nx = (-(p[3] - p[1]) / len) * 4;
      const ny = ((p[2] - p[0]) / len) * 4;
      ends = `${n(p[0] - nx)} ${n(p[1] - ny)} m ${n(p[0] + nx)} ${n(p[1] + ny)} l ${n(p[2] - nx)} ${n(p[3] - ny)} m ${n(p[2] + nx)} ${n(p[3] + ny)} l S `;
    }
    const ops =
      `q 1 J 1 j 0.75 w ${col} RG ${path}S ${ends}Q ` +
      `q ${n(cos)} ${n(sin)} ${n(-sin)} ${n(cos)} ${n(ax)} ${n(ay)} cm ` +
      `1 1 1 rg ${col} RG 0.5 w ${n(-bw / 2)} ${n(-bh / 2)} ${n(bw)} ${n(bh)} re B ` +
      `BT ${col} rg /Helv ${SIZE} Tf ${n(-w / 2)} ${n(-SIZE * 0.35)} Td ${font.encodeText(text).toString()} Tj ET Q`;

    // bounding box: the shape plus the turned label box
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < p.length; i += 2) {
      xs.push(p[i]);
      ys.push(p[i + 1]);
    }
    for (const [lx, ly] of [
      [-bw / 2, -bh / 2],
      [bw / 2, -bh / 2],
      [bw / 2, bh / 2],
      [-bw / 2, bh / 2],
    ]) {
      xs.push(ax + lx * cos - ly * sin);
      ys.push(ay + lx * sin + ly * cos);
    }
    const pad = 6;
    const rect = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];

    const appearance = ctx.register(
      ctx.stream(ops, {
        Type: 'XObject',
        Subtype: 'Form',
        FormType: 1,
        BBox: rect,
        Resources: { Font: { Helv: font.ref } },
      }),
    );
    const geometry =
      m.kind === 'distance'
        ? { Subtype: 'Line', L: p.slice(0, 4), IT: 'LineDimension', LE: ['Butt', 'Butt'], Cap: true }
        : m.kind === 'perimeter'
          ? { Subtype: 'PolyLine', Vertices: p, IT: 'PolyLineDimension' }
          : { Subtype: 'Polygon', Vertices: p, IT: 'PolygonDimension' };
    const dict = ctx.obj({
      Type: 'Annot',
      ...geometry,
      Rect: rect,
      C: INK,
      F: 4,
      BS: { W: 0.75, S: 'S' },
      Contents: PDFHexString.fromText(text),
      NM: PDFString.of(m.id),
      T: PDFString.of('Kagiz'),
      M: stamp,
      Measure: measureDict(unit, ratio),
      AP: { N: appearance },
    });
    page.node.addAnnot(ctx.register(dict));
  }
}

export const embedLabelFont = (doc: PDFDocument) => doc.embedFont(StandardFonts.Helvetica);
