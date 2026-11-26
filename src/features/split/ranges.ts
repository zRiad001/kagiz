// Small helpers for page ranges, shared by the page tools.

/** [0, 1, 2, 4] -> "1-3, 5" (the spelling the range boxes accept). */
export function toRangeText(indexes: number[], sep = ', '): string {
  const out: string[] = [];
  let i = 0;
  while (i < indexes.length) {
    let j = i;
    while (j + 1 < indexes.length && indexes[j + 1] === indexes[j] + 1) j++;
    out.push(j > i ? `${indexes[i] + 1}-${indexes[j] + 1}` : `${indexes[i] + 1}`);
    i = j + 1;
  }
  return out.join(sep);
}

/** A file-name friendly range: [0, 1, 2, 4] -> "1-3_5". */
export const rangeLabel = (indexes: number[]) => toRangeText(indexes, '_');

/** Characters Windows does not allow in file names are replaced; the name is kept short. */
export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  return (cleaned || 'file').slice(0, 120);
}

/** "3 pages" / "1 page" */
export const pagesWord = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;
