// Builds a .docx from the text of the current document (layout simplified).
import * as docx from 'docx';
import { canvasToBytes, docBaseName, openCurrentPdf, renderProxy } from '../app';
import { bodySize, pageFrags, paragraphs, paraRuns, type Frag } from './layout';

export interface WordResult {
  bytes: Uint8Array;
  /** pages without text added as pictures */
  pictures: number;
  /** pages without text left out */
  empty: number;
}

export async function buildDocx(pages: number[], opts: { pictures: boolean }, progress: (text: string) => void = () => {}): Promise<WordResult> {
  const { pdf, close } = await openCurrentPdf();
  try {
    type Page = { index: number; width: number; height: number; paras: ReturnType<typeof paragraphs>; picture?: Uint8Array; pw: number; ph: number };
    const read: Page[] = [];
    const allFrags: Frag[] = [];
    for (let k = 0; k < pages.length; k++) {
      progress(`Reading page ${pages[k] + 1} (${k + 1} of ${pages.length})`);
      const proxy = await pdf.getPage(pages[k] + 1);
      const { frags, width, height } = await pageFrags(proxy);
      allFrags.push(...frags);
      const page: Page = { index: pages[k], width, height, paras: paragraphs(frags), pw: 0, ph: 0 };
      if (!frags.length && opts.pictures) {
        const canvas = await renderProxy(proxy, 150 / 72);
        page.picture = await canvasToBytes(canvas, 'image/jpeg', 0.85);
        page.pw = canvas.width;
        page.ph = canvas.height;
        canvas.width = canvas.height = 0;
      }
      read.push(page);
    }
    progress('Writing the Word document');
    const body = bodySize(allFrags);
    const first = read[0];
    const margin = 1134; // 20 mm in twips
    const pageW = Math.round((first?.width ?? 595) * 20);
    const pageH = Math.round((first?.height ?? 842) * 20);
    const textWidthPx = ((pageW - 2 * margin) / 20) * (96 / 72);
    const textHeightPx = ((pageH - 2 * margin) / 20) * (96 / 72);
    const half = (pt: number) => Math.max(2, Math.round(pt * 2));

    const children: InstanceType<typeof docx.Paragraph>[] = [];
    let pictures = 0;
    let empty = 0;
    read.forEach((page, pi) => {
      const breakBefore = pi > 0;
      if (!page.paras.length) {
        const note = page.picture
          ? `Page ${page.index + 1} has no text, so it is included as a picture. Use Recognise text (OCR) in Kagiz to make it editable.`
          : `Page ${page.index + 1} has no text.`;
        children.push(
          new docx.Paragraph({
            pageBreakBefore: breakBefore,
            children: [new docx.TextRun({ text: note, italics: true, color: '74807C', size: 18 })],
          }),
        );
        if (page.picture) {
          const k = Math.min(textWidthPx / page.pw, (textHeightPx - 40) / page.ph);
          children.push(
            new docx.Paragraph({
              children: [
                new docx.ImageRun({
                  type: 'jpg',
                  data: page.picture,
                  transformation: { width: Math.round(page.pw * k), height: Math.round(page.ph * k) },
                  altText: { name: `Page ${page.index + 1}`, description: `Picture of page ${page.index + 1}`, title: `Page ${page.index + 1}` },
                }),
              ],
            }),
          );
          pictures++;
        } else empty++;
        return;
      }
      page.paras.forEach((p, i) => {
        const runs = paraRuns(p);
        if (!runs.length) return;
        const text = runs.map((r) => r.text).join('');
        const ratio = p.size / body;
        const short = text.length < 140 && p.lines.length <= 3;
        const heading =
          short && ratio >= 1.6
            ? docx.HeadingLevel.HEADING_1
            : short && ratio >= 1.3
              ? docx.HeadingLevel.HEADING_2
              : short && ratio >= 1.12
                ? docx.HeadingLevel.HEADING_3
                : undefined;
        children.push(
          new docx.Paragraph({
            heading,
            pageBreakBefore: breakBefore && i === 0,
            spacing: heading ? undefined : { after: 120 },
            children: runs.map(
              (r) =>
                new docx.TextRun({
                  text: r.text,
                  bold: heading ? undefined : r.bold || undefined,
                  italics: r.italic || undefined,
                  // Body text keeps the document size; noticeably different text keeps its own.
                  size: heading || Math.abs(r.size - body) < 0.75 ? undefined : half(r.size),
                }),
            ),
          }),
        );
      });
    });

    const doc = new docx.Document({
      creator: 'Kagiz',
      title: docBaseName(),
      styles: { default: { document: { run: { size: half(Math.min(14, Math.max(8, body))) } } } },
      sections: [
        {
          properties: {
            page: {
              size: { width: pageW, height: pageH },
              margin: { top: margin, bottom: margin, left: margin, right: margin },
            },
          },
          children: children.length ? children : [new docx.Paragraph('')],
        },
      ],
    });
    const blob = await docx.Packer.toBlob(doc);
    return { bytes: new Uint8Array(await blob.arrayBuffer()), pictures, empty };
  } finally {
    close();
  }
}
