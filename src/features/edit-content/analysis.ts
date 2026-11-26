// What edit mode shows on a page: its text blocks (with the verdict whether each can
// be removed exactly) and its pictures. Worked out once per page of a source file.
import { PDFDocument } from '@cantoo/pdf-lib';
import type { PDFPageProxy } from 'pdfjs-dist';
import { getSource, state, type PageRef } from '../app';
import { makeBlocks, matchBlock, readItems, type Block, type Pt, type Verdict } from './blocks';
import { scanPage, type Color } from './interp';
import { documentResets } from './store';

export interface BlockInfo {
  block: Block;
  verdict: Verdict;
  /** what the font of the block looks like, for the formatting controls */
  bold: boolean;
  italic: boolean;
  color: string;
  fontName: string;
}

export interface ImageInfo {
  id: string;
  index: number;
  corners: Pt[];
  removable: boolean;
  why?: string;
}

export interface Analysis {
  blocks: BlockInfo[];
  images: ImageInfo[];
}

const docs = new Map<string, Promise<PDFDocument>>();
const cache = new Map<string, Promise<Analysis>>();

export function clearAnalyses() {
  docs.clear();
  cache.clear();
}
documentResets.add(clearAnalyses);

const hex = (v: number) =>
  Math.round(Math.max(0, Math.min(1, v)) * 255)
    .toString(16)
    .padStart(2, '0');

export function colorHex(c: Color | undefined): string {
  if (!c) return '#000000';
  if (c.space === 'gray') return `#${hex(c.c[0])}${hex(c.c[0])}${hex(c.c[0])}`;
  if (c.space === 'rgb') return `#${c.c.map(hex).join('')}`;
  if (c.space === 'cmyk') {
    const [cy, m, y, k] = c.c;
    return `#${hex((1 - cy) * (1 - k))}${hex((1 - m) * (1 - k))}${hex((1 - y) * (1 - k))}`;
  }
  return '#000000';
}

export function analyse(page: PageRef, proxy: PDFPageProxy): Promise<Analysis> {
  const key = `${page.srcId}:${page.index}`;
  // every edit replaces the document: forget files that are no longer open
  const live = new Set(state().pages.map((p) => p.srcId));
  for (const id of docs.keys()) if (!live.has(id)) docs.delete(id);
  for (const k of cache.keys()) if (!live.has(k.split(':')[0])) cache.delete(k);
  let hit = cache.get(key);
  if (!hit) {
    hit = (async () => {
      let docP = docs.get(page.srcId);
      if (!docP) {
        docP = PDFDocument.load(getSource(page.srcId).bytes, { ignoreEncryption: true, updateMetadata: false });
        docs.set(page.srcId, docP);
      }
      const [doc, items] = await Promise.all([docP, readItems(proxy)]);
      let scan: ReturnType<typeof scanPage> | null = null;
      try {
        scan = scanPage(doc, page.index);
      } catch (e) {
        console.error('could not read the page content', e);
      }
      const blocks = makeBlocks(items).map((block): BlockInfo => {
        const verdict = scan ? matchBlock(block, scan) : { exact: false, ops: [], why: 'the page content could not be read' };
        const f = verdict.ops[0]?.font;
        return {
          block,
          verdict,
          bold: f?.bold ?? false,
          italic: f?.italic ?? false,
          color: colorHex(verdict.ops[0]?.fill),
          fontName: f?.baseFont || '',
        };
      });
      const images = (scan?.images ?? []).map((im, index) => ({
        id: `i${index}`,
        index,
        corners: im.corners,
        removable: im.removable,
        why: im.why,
      }));
      return { blocks, images };
    })();
    cache.set(key, hit);
    hit.catch(() => cache.delete(key));
  }
  return hit;
}
