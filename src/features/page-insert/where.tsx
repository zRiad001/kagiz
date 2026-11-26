// "Where do the new pages go?" shared by Insert blank page, Insert images and Combine files.
import { Field, Select, state } from '../app';

export type Where = 'sel-after' | 'sel-before' | 'cur-after' | 'cur-before' | 'start' | 'end';

const selectedIndexes = () => {
  const s = state();
  const sel = new Set(s.selected);
  return s.pages.map((p, i) => (sel.has(p.key) ? i : -1)).filter((i) => i >= 0);
};

/** The choices that make sense right now: the organiser selection if there is one, else the page in view. */
export function whereOptions(): { value: Where; label: string }[] {
  const s = state();
  const sel = selectedIndexes();
  const head: { value: Where; label: string }[] = sel.length
    ? [
        { value: 'sel-after', label: sel.length === 1 ? `After page ${sel[0] + 1} (selected)` : 'After the selected pages' },
        { value: 'sel-before', label: sel.length === 1 ? `Before page ${sel[0] + 1} (selected)` : 'Before the selected pages' },
      ]
    : [
        { value: 'cur-after', label: `After page ${s.current + 1} (the page in view)` },
        { value: 'cur-before', label: `Before page ${s.current + 1} (the page in view)` },
      ];
  return [...head, { value: 'start', label: 'At the start' }, { value: 'end', label: 'At the end' }];
}

export const defaultWhere = (): Where => (selectedIndexes().length ? 'sel-after' : 'cur-after');

/** Index in the page list where the new pages go. */
export function positionFor(where: Where): number {
  const s = state();
  const sel = selectedIndexes();
  switch (where) {
    case 'sel-after':
      return sel.length ? sel[sel.length - 1] + 1 : s.pages.length;
    case 'sel-before':
      return sel.length ? sel[0] : 0;
    case 'cur-after':
      return Math.min(s.pages.length, s.current + 1);
    case 'cur-before':
      return Math.min(s.pages.length, s.current);
    case 'start':
      return 0;
    default:
      return s.pages.length;
  }
}

export function WhereField({ value, onChange }: { value: Where; onChange: (w: Where) => void }) {
  return (
    <Field label="Position">
      <Select value={value} onChange={onChange} options={whereOptions()} />
    </Field>
  );
}
