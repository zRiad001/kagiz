import { useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import {
  Button,
  Dialog,
  Field,
  IconButton,
  MM,
  NumberInput,
  Segmented,
  Select,
  notify,
  openDialog,
  pickFiles,
  state,
  viewSize,
  withBusy,
} from '../app';
import { IMAGE_KIND, PAPERS, blankPdf, imagesToPdf, prepareImage, type ImageFit, type PreparedImage } from './build';
import { WhereField, defaultWhere, positionFor, type Where } from './where';
import './page-insert.css';

/* ---------- blank pages ---------- */

export interface BlankOptions {
  /** 'same' | a paper id | 'custom' */
  size: string;
  landscape: boolean;
  customW: number;
  customH: number;
  count: number;
  where: Where;
}

let lastBlank: Partial<BlankOptions> = {};

/** The page "same as current" refers to: the first selected page, else the page in view. */
function referencePage() {
  const s = state();
  return s.pages.find((p) => s.selected.includes(p.key)) ?? s.pages[Math.min(s.current, s.pages.length - 1)];
}

/** Size in points of the page described by the options. `ref` is what "same as current" means. */
export function blankSize(o: BlankOptions, ref: [number, number]): [number, number] {
  if (o.size === 'same') return ref;
  let w: number;
  let h: number;
  if (o.size === 'custom') {
    w = o.customW * MM;
    h = o.customH * MM;
  } else {
    const p = PAPERS.find((x) => x.id === o.size) ?? PAPERS[0];
    w = p.w;
    h = p.h;
  }
  return o.landscape ? [Math.max(w, h), Math.min(w, h)] : [Math.min(w, h), Math.max(w, h)];
}

/** Builds and inserts the pages. Separate from the dialog so it can be driven without one. */
export async function insertBlankPages(o: BlankOptions): Promise<boolean> {
  const ref = referencePage();
  const [w, h] = blankSize(o, ref ? viewSize(ref) : [PAPERS[0].w, PAPERS[0].h]);
  const at = positionFor(o.where);
  await state().insertDocument('Blank page.pdf', await blankPdf(w, h, o.count), at);
  return true;
}

function BlankDialog({ close }: { close: (o?: BlankOptions) => void }) {
  const ref = referencePage();
  const refSize: [number, number] = ref ? viewSize(ref) : [PAPERS[0].w, PAPERS[0].h];
  const [o, setO] = useState<BlankOptions>({
    size: 'same',
    landscape: false,
    customW: 210,
    customH: 297,
    count: 1,
    where: defaultWhere(),
    ...lastBlank,
  });
  const set = (p: Partial<BlankOptions>) => setO((x) => ({ ...x, ...p }));
  const [w, h] = blankSize(o, refSize);
  const k = 120 / Math.max(w, h);
  const customOk = o.size !== 'custom' || (o.customW >= 10 && o.customH >= 10 && o.customW <= 5000 && o.customH <= 5000);
  const valid = o.count >= 1 && o.count <= 500 && customOk;
  const options = [
    { value: 'same', label: ref ? `Same as page ${state().pages.indexOf(ref) + 1}` : 'Same as the current page' },
    ...PAPERS.map((p) => ({ value: p.id, label: p.label })),
    { value: 'custom', label: 'Custom size' },
  ];
  return (
    <Dialog
      title="Insert blank page"
      submitLabel="Insert pages"
      submitDisabled={!valid}
      onClose={() => close()}
      onSubmit={() => {
        lastBlank = o;
        close(o);
      }}
    >
      <Field label="Page size">
        <Select value={o.size} onChange={(size) => set({ size })} options={options} />
      </Field>
      {o.size === 'custom' && (
        <Field label="Width × height">
          <NumberInput value={o.customW} onChange={(customW) => set({ customW })} min={10} max={5000} unit="mm" />
          <span aria-hidden>×</span>
          <NumberInput value={o.customH} onChange={(customH) => set({ customH })} min={10} max={5000} unit="mm" />
        </Field>
      )}
      {o.size !== 'same' && (
        <Field label="Orientation">
          <Segmented
            label="Orientation"
            value={o.landscape ? 'landscape' : 'portrait'}
            onChange={(v) => set({ landscape: v === 'landscape' })}
            options={[
              { value: 'portrait', label: 'Portrait' },
              { value: 'landscape', label: 'Landscape' },
            ]}
          />
        </Field>
      )}
      <WhereField value={o.where} onChange={(where) => set({ where })} />
      <Field label="Number of pages">
        <NumberInput value={o.count} onChange={(count) => set({ count: Math.round(count) })} min={1} max={500} step={1} unit="pages" />
      </Field>
      <div className="pi-preview" aria-hidden>
        <div className="pi-sheet" style={{ width: w * k, height: h * k }} />
        <span className="pi-size">
          {Math.round(w / MM)} × {Math.round(h / MM)} mm
        </span>
      </div>
    </Dialog>
  );
}

/* ---------- images as pages ---------- */

export interface ImageOptions {
  fit: ImageFit;
  where: Where;
}

let lastImages: Partial<ImageOptions> = {};

/** Builds one page per image and inserts them. Separate from the dialog so it can be driven without one. */
export async function insertImagePages(images: PreparedImage[], o: ImageOptions): Promise<void> {
  const at = positionFor(o.where);
  await state().insertDocument('Images.pdf', await imagesToPdf(images, o.fit), at);
}

interface Item extends PreparedImage {
  id: number;
  url: string;
}

let itemSeq = 0;

async function readImages(files: { name: string; bytes: Uint8Array }[]): Promise<Item[]> {
  const out: Item[] = [];
  for (const f of files) {
    try {
      const img = await prepareImage(f.name, f.bytes);
      const mime = img.type === 'png' ? 'image/png' : 'image/jpeg';
      out.push({ ...img, id: ++itemSeq, url: URL.createObjectURL(new Blob([img.bytes as BlobPart], { type: mime })) });
    } catch {
      notify(`${f.name} is not an image Kagiz can read. Use PNG or JPG.`, 'error');
    }
  }
  return out;
}

function ImagesDialog({ first, close }: { first: Item[]; close: (r?: { items: Item[]; o: ImageOptions }) => void }) {
  const [items, setItems] = useState<Item[]>(first);
  const [o, setO] = useState<ImageOptions>({ fit: 'a4', where: defaultWhere(), ...lastImages });
  const add = async () => {
    const more = await readImages(await pickFiles(IMAGE_KIND, true));
    setItems((x) => [...x, ...more]);
  };
  return (
    <Dialog
      title="Insert images as pages"
      submitLabel="Insert pages"
      submitDisabled={!items.length}
      width={520}
      onClose={() => close()}
      onSubmit={() => {
        lastImages = o;
        close({ items, o });
      }}
      footerStart={
        <Button icon={ImagePlus} onClick={add}>
          Add images
        </Button>
      }
    >
      {items.length ? (
        <div className="pi-list">
          {items.map((it) => (
            <div key={it.id} className="pi-row">
              <img src={it.url} alt="" />
              <span>
                <span className="pi-name" style={{ display: 'block' }}>
                  {it.name}
                </span>
                <span className="pi-meta">
                  {it.w} × {it.h} px
                </span>
              </span>
              <IconButton icon={Trash2} label={`Remove ${it.name}`} small onClick={() => setItems((x) => x.filter((y) => y.id !== it.id))} />
            </div>
          ))}
        </div>
      ) : (
        <div className="pi-empty">Use Add images to choose PNG or JPG pictures. Each one becomes a page.</div>
      )}
      <Field
        label="Page size"
        hint={o.fit === 'a4' ? 'A4 with a 10 mm margin; wide images get a landscape page.' : 'Each page is as large as its image, at 96 dpi.'}
      >
        <Segmented
          label="Page size"
          value={o.fit}
          onChange={(fit) => setO((x) => ({ ...x, fit }))}
          options={[
            { value: 'a4', label: 'Fit to A4' },
            { value: 'image', label: 'Same as image' },
          ]}
        />
      </Field>
      <WhereField value={o.where} onChange={(where) => setO((x) => ({ ...x, where }))} />
    </Dialog>
  );
}

export async function insertBlankCommand() {
  const o = await openDialog<BlankOptions>((close) => <BlankDialog close={close} />);
  if (!o) return;
  const done = await withBusy('Inserting pages', () => insertBlankPages(o));
  if (done) notify(o.count === 1 ? 'Blank page inserted' : `${o.count} blank pages inserted`);
}

export async function insertImagesCommand() {
  const first = await readImages(await pickFiles(IMAGE_KIND, true));
  if (!first.length) return;
  const r = await openDialog<{ items: Item[]; o: ImageOptions }>((close) => <ImagesDialog first={first} close={close} />);
  if (!r) return;
  const ok = await withBusy('Inserting images', async () => {
    await insertImagePages(r.items, r.o);
    return true;
  });
  if (ok) notify(r.items.length === 1 ? 'Image inserted as a page' : `${r.items.length} images inserted as pages`);
}
