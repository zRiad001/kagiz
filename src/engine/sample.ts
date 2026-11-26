import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';

const LOREM =
  'A page is a fixed rectangle. Everything a PDF editor does comes down to placing marks inside that rectangle and keeping them where they were put. ' +
  'This sample exists so the reader, the search field and the page organiser have something real to work on before you open a file of your own.';

/** A small sample for first launch: 6 sheets of different sizes with searchable text. */
export async function makeSample(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const body = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.11, 0.11);
  const soft = rgb(0.42, 0.46, 0.45);

  const sheets: [string, number, number][] = [
    ['Reading', 595.28, 841.89],
    ['Searching', 595.28, 841.89],
    ['A landscape sheet', 841.89, 595.28],
    ['Organising pages', 595.28, 841.89],
    ['A smaller sheet, A5', 419.53, 595.28],
    ['Saving', 595.28, 841.89],
  ];

  sheets.forEach(([title, w, h], i) => {
    const page = doc.addPage([w, h]);
    const m = 56;
    page.drawText(`Sheet ${i + 1}`, { x: m, y: h - m - 10, size: 10, font: body, color: soft });
    page.drawText(title, { x: m, y: h - m - 46, size: 28, font: bold, color: ink });
    page.drawRectangle({ x: m, y: h - m - 62, width: 64, height: 5, color: rgb(1, 0.85, 0.24) });
    let y = h - m - 100;
    for (let k = 0; k < 4 && y > m + 60; k++) {
      page.drawText(LOREM, { x: m, y, size: 11, font: body, color: ink, maxWidth: w - m * 2, lineHeight: 16 });
      y -= Math.ceil((body.widthOfTextAtSize(LOREM, 11) / (w - m * 2)) + 1) * 16 + 14;
    }
    page.drawText(`${i + 1}`, { x: w / 2 - 3, y: 30, size: 9, font: body, color: soft });
  });

  doc.setTitle('Kagiz sample');
  return doc.save();
}
