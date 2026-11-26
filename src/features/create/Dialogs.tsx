import { useEffect, useMemo, useState } from 'react';
import { Checkbox, Dialog, Field, NumberInput, Segmented, Select } from '../app';
import { IMAGE_PAGES, PAGE_SIZES, type ClipImage, type ImagePage, type PageSizeId, type TextOptions } from './ops';

// The user's last choices, kept for the session.
const last = {
  blank: { size: 'a4' as PageSizeId, landscape: false, pages: 1 },
  text: { size: 'a4' as PageSizeId, landscape: false, fontSize: 11, margin: 20, numbers: true, fixed: false },
  image: 'a4' as ImagePage,
};

const SIZE_OPTIONS = PAGE_SIZES.map((p) => ({ value: p.id, label: p.label }));
const ORIENTATION = [
  { value: 'portrait', label: 'Portrait' },
  { value: 'landscape', label: 'Landscape' },
] as const;

export interface BlankOptions {
  size: PageSizeId;
  landscape: boolean;
  pages: number;
}

export function BlankDialog({ close }: { close: (o?: BlankOptions) => void }) {
  const [size, setSize] = useState(last.blank.size);
  const [landscape, setLandscape] = useState(last.blank.landscape);
  const [pages, setPages] = useState(last.blank.pages);
  const ok = Number.isInteger(pages) && pages >= 1 && pages <= 500;
  return (
    <Dialog
      title="New blank document"
      width={400}
      onClose={() => close()}
      onSubmit={() => {
        last.blank = { size, landscape, pages };
        close({ size, landscape, pages });
      }}
      submitLabel="Create document"
      submitDisabled={!ok}
    >
      <Field label="Page size">
        <Select value={size} onChange={setSize} options={SIZE_OPTIONS} />
      </Field>
      <Field label="Orientation">
        <Segmented
          label="Orientation"
          value={landscape ? 'landscape' : 'portrait'}
          onChange={(v) => setLandscape(v === 'landscape')}
          options={[...ORIENTATION]}
        />
      </Field>
      <Field label="Number of pages" hint={ok ? undefined : 'Enter a whole number from 1 to 500.'}>
        <NumberInput value={pages} onChange={setPages} min={1} max={500} unit="pages" />
      </Field>
    </Dialog>
  );
}

export function TextDialog({ fileName, chars, close }: { fileName: string; chars: number; close: (o?: TextOptions) => void }) {
  const [o, setO] = useState(last.text);
  const patch = (p: Partial<typeof o>) => setO((x) => ({ ...x, ...p }));
  const ok = o.fontSize >= 4 && o.fontSize <= 72 && o.margin >= 0 && o.margin <= 60;
  return (
    <Dialog
      title="Create PDF from a text file"
      width={420}
      onClose={() => close()}
      onSubmit={() => {
        last.text = o;
        close(o);
      }}
      submitLabel="Create PDF"
      submitDisabled={!ok}
    >
      <p className="dialog-text">
        {fileName}, {chars.toLocaleString('en')} characters.
      </p>
      <Field label="Page size">
        <Select value={o.size} onChange={(size) => patch({ size })} options={SIZE_OPTIONS} />
      </Field>
      <Field label="Orientation">
        <Segmented
          label="Orientation"
          value={o.landscape ? 'landscape' : 'portrait'}
          onChange={(v) => patch({ landscape: v === 'landscape' })}
          options={[...ORIENTATION]}
        />
      </Field>
      <Field label="Letters">
        <Segmented
          label="Letters"
          value={o.fixed ? 'fixed' : 'normal'}
          onChange={(v) => patch({ fixed: v === 'fixed' })}
          options={[
            { value: 'normal', label: 'Normal' },
            { value: 'fixed', label: 'Fixed width' },
          ]}
        />
      </Field>
      <Field label="Text size" hint={o.fixed ? 'Fixed width keeps columns lined up. Letters outside the Western alphabet become “?”.' : undefined}>
        <NumberInput value={o.fontSize} onChange={(fontSize) => patch({ fontSize })} min={4} max={72} step={0.5} unit="pt" />
      </Field>
      <Field label="Margins">
        <NumberInput value={o.margin} onChange={(margin) => patch({ margin })} min={0} max={60} unit="mm" />
      </Field>
      <Checkbox checked={o.numbers} onChange={(numbers) => patch({ numbers })} label="Number the pages" />
    </Dialog>
  );
}

export function ClipboardDialog({ image, close }: { image: ClipImage; close: (page?: ImagePage) => void }) {
  const [page, setPage] = useState(last.image);
  const url = useMemo(() => URL.createObjectURL(new Blob([image.bytes as BlobPart], { type: image.type })), [image]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <Dialog
      title="Create PDF from clipboard image"
      width={400}
      onClose={() => close()}
      onSubmit={() => {
        last.image = page;
        close(page);
      }}
      submitLabel="Create PDF"
    >
      <div className="create-preview">
        <img src={url} alt="The image on the clipboard" />
      </div>
      <Field label="Page" hint={page === 'image' ? undefined : 'Large pictures are shrunk to fit; small ones keep their size.'}>
        <Select value={page} onChange={setPage} options={IMAGE_PAGES} />
      </Field>
    </Dialog>
  );
}
