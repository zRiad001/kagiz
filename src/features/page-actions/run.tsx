// The three most common page jobs, reachable from anywhere (All tools, the palette),
// not only from inside the Organise pages screen.
import { useState } from 'react';
import { Checkbox, Dialog, Field, Segmented, TextInput, notify, openDialog, parsePageRange, state } from '../app';

/** [0, 1, 2, 4] -> "1-3, 5" */
function toRange(indexes: number[]): string {
  const sorted = [...new Set(indexes)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(i === j ? `${sorted[i] + 1}` : `${sorted[i] + 1}-${sorted[j] + 1}`);
    i = j;
  }
  return parts.join(', ');
}

/** The pages an action should start from: the organiser's selection, else the page in view. */
function startingRange(): string {
  const s = state();
  const sel = new Set(s.selected);
  const picked = s.pages.map((p, i) => (sel.has(p.key) ? i : -1)).filter((i) => i >= 0);
  return toRange(picked.length ? picked : [s.current]);
}

type Turn = 'left' | 'right' | 'half';
interface Choice {
  pages: number[];
  turn: Turn;
  removeAfter: boolean;
}

function PagesDialog({ kind, close }: { kind: 'delete' | 'rotate' | 'extract'; close: (c?: Choice) => void }) {
  const count = state().pages.length;
  const [text, setText] = useState(startingRange);
  const [turn, setTurn] = useState<Turn>('right');
  const [removeAfter, setRemoveAfter] = useState(false);
  const pages = parsePageRange(text, count);
  const empty = !text.trim();
  const all = !!pages && pages.length === count;
  // deleting needs an explicit choice, and something must be left afterwards
  const blocked = !pages || !pages.length || (kind === 'delete' && (empty || all)) || (kind === 'extract' && removeAfter && all);
  const title = kind === 'delete' ? 'Delete pages' : kind === 'rotate' ? 'Rotate pages' : 'Extract pages';
  const hint = !pages
    ? `Use page numbers from 1 to ${count}, e.g. 1-3, 5, 8-`
    : kind === 'delete' && (empty || all)
      ? 'A document needs at least one page. Type the pages to delete.'
      : kind === 'extract' && removeAfter && all
        ? 'A document needs at least one page.'
        : kind === 'delete'
          ? `e.g. 1-3, 5, 8-   ${pages.length} of ${count} pages will be deleted`
          : `e.g. 1-3, 5, 8-   Empty means all ${count} pages`;
  return (
    <Dialog
      title={title}
      onClose={() => close()}
      onSubmit={() => pages && close({ pages, turn, removeAfter })}
      submitLabel={kind === 'extract' ? 'Extract pages' : title}
      submitDisabled={blocked}
      width={430}
    >
      <Field label="Pages" hint={hint}>
        <TextInput value={text} onChange={setText} autoFocus invalid={!pages || (kind === 'delete' && !empty && all)} placeholder="e.g. 1-3, 5, 8-" />
      </Field>
      {kind === 'rotate' && (
        <Field label="Turn">
          <Segmented
            label="Turn"
            value={turn}
            onChange={setTurn}
            options={[
              { value: 'left', label: 'Left 90°' },
              { value: 'right', label: 'Right 90°' },
              { value: 'half', label: 'Upside down' },
            ]}
          />
        </Field>
      )}
      {kind === 'extract' && (
        <>
          <p className="dialog-text">The pages are saved as a new PDF. This document stays as it is unless you choose otherwise.</p>
          <Checkbox checked={removeAfter} onChange={setRemoveAfter} label="Delete them from this document afterwards" />
        </>
      )}
    </Dialog>
  );
}

const ask = (kind: 'delete' | 'rotate' | 'extract') => openDialog<Choice>((close) => <PagesDialog kind={kind} close={close} />);
const keysOf = (pages: number[]) => pages.map((i) => state().pages[i]?.key).filter((k): k is string => !!k);
const plural = (n: number) => (n === 1 ? '1 page' : `${n} pages`);

export async function deletePages() {
  const c = await ask('delete');
  if (!c) return;
  state().remove(keysOf(c.pages));
  notify(`${plural(c.pages.length)} deleted. Ctrl+Z undoes this`);
}

export async function rotatePages() {
  const c = await ask('rotate');
  if (!c) return;
  const keys = keysOf(c.pages);
  if (c.turn === 'half') {
    // two quarter turns, folded into a single undo step
    const set = new Set(keys);
    const s = state();
    s.editPages(s.pages.map((p) => (set.has(p.key) ? { ...p, rot: ((p.rot + 180) % 360) as typeof p.rot } : p)));
  } else {
    state().rotate(keys, c.turn === 'left' ? -90 : 90);
  }
  notify(`${plural(keys.length)} rotated`);
}

export async function extractPages() {
  const c = await ask('extract');
  if (!c) return;
  const keys = keysOf(c.pages);
  await state().extract(keys);
  if (c.removeAfter) state().remove(keys);
}
