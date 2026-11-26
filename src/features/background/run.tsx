// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
import { useState } from 'react';
import { ImagePlus, PaintBucket } from 'lucide-react';
import type { PDFDocument } from '@cantoo/pdf-lib';
import type { Feature } from '../api';
import { Button, Dialog, Field, Segmented, Select, notify, openDialog, parsePageRange, pickFiles, state, transformDocument } from '../app';
import { ColorField, IMAGE_KIND, PagePreview, RangeField, SliderField, Split, colorOf, imageKind, overlay, selectedRangeText } from '../watermark/lib';

interface Background {
  kind: 'color' | 'image';
  color: string;
  image: { name: string; bytes: Uint8Array } | null;
  fit: 'cover' | 'contain' | 'stretch';
  opacity: number;
  range: string;
}

const TINTS = ['#ffffff', '#f5f0e1', '#fff7d6', '#e6efe6', '#e3ecf6', '#ececec', '#2b2f2e'];

/** Paints the background behind the content of the given pages. Used by the real action and by the preview. */
export async function applyBackground(doc: PDFDocument, o: Background, targets: number[]) {
  let img = null;
  if (o.kind === 'image' && o.image) {
    const type = imageKind(o.image.bytes);
    if (!type) throw new Error('This image is not a PNG or JPG file.');
    img = type === 'png' ? await doc.embedPng(o.image.bytes) : await doc.embedJpg(o.image.bytes);
  }
  const opacity = o.opacity / 100;
  for (const i of targets) {
    overlay(doc.getPage(i), 'back', (vw, vh) => {
      const page = doc.getPage(i);
      if (!img) {
        page.drawRectangle({ x: 0, y: 0, width: vw, height: vh, color: colorOf(o.color), opacity });
        return;
      }
      const k = o.fit === 'cover' ? Math.max(vw / img.width, vh / img.height) : Math.min(vw / img.width, vh / img.height);
      const w = o.fit === 'stretch' ? vw : img.width * k;
      const h = o.fit === 'stretch' ? vh : img.height * k;
      page.drawImage(img, { x: (vw - w) / 2, y: (vh - h) / 2, width: w, height: h, opacity });
    });
  }
}

let last: Background = { kind: 'color', color: '#f5f0e1', image: null, fit: 'cover', opacity: 100, range: '' };

function BackgroundDialog({ close }: { close: (o?: Background) => void }) {
  const count = state().pages.length;
  const [o, setO] = useState(() => ({ ...last, range: selectedRangeText() }));
  const set = <K extends keyof Background>(k: K, v: Background[K]) => setO((p) => ({ ...p, [k]: v }));
  const targets = parsePageRange(o.range, count);
  const ready = !!targets?.length && (o.kind === 'color' || !!o.image);

  const choose = async () => {
    const [file] = await pickFiles(IMAGE_KIND, false);
    if (!file) return;
    if (!imageKind(file.bytes)) return notify('That file is not a PNG or JPG image. Choose another one.', 'error');
    set('image', { name: file.name, bytes: file.bytes });
  };

  return (
    <Dialog
      title="Add background"
      width={680}
      onClose={() => close()}
      onSubmit={() => {
        last = o;
        close(o);
      }}
      submitLabel="Add background"
      submitDisabled={!ready}
    >
      <Split
        preview={<PagePreview index={targets?.[0] ?? 0} deps={[JSON.stringify({ ...o, image: o.image?.name })]} build={(doc) => (ready ? applyBackground(doc, o, [0]) : undefined)} />}
      >
        <Field label="Background">
          <Segmented
            label="Background type"
            value={o.kind}
            onChange={(v) => set('kind', v)}
            options={[
              { value: 'color', label: 'Solid colour' },
              { value: 'image', label: 'Image' },
            ]}
          />
        </Field>
        {o.kind === 'color' ? (
          <ColorField value={o.color} onChange={(v) => set('color', v)} colors={TINTS} />
        ) : (
          <>
            <Field label="Image" hint={o.image ? undefined : 'Choose a PNG or JPG file'}>
              <Button icon={ImagePlus} onClick={choose}>
                {o.image ? 'Change image' : 'Choose image'}
              </Button>
              {o.image && <span className="dt-file">{o.image.name}</span>}
            </Field>
            <Field label="Fit">
              <Select
                value={o.fit}
                onChange={(v) => set('fit', v)}
                options={[
                  { value: 'cover', label: 'Fill the page (trim the edges)' },
                  { value: 'contain', label: 'Fit inside the page' },
                  { value: 'stretch', label: 'Stretch to the page' },
                ]}
              />
            </Field>
          </>
        )}
        <SliderField label="Opacity" value={o.opacity} onChange={(v) => set('opacity', v)} min={5} max={100} unit="%" />
        <RangeField value={o.range} onChange={(v) => set('range', v)} count={count} />
        <p className="dt-note">The background goes behind the content. Pages that already have a solid background, such as scans, will hide it.</p>
      </Split>
    </Dialog>
  );
}

const feature: Feature = {
  id: 'background',
  commands: [
    {
      id: 'background.add',
      title: 'Add background',
      description: 'Put a colour or a picture behind the content of the pages',
      group: 'edit',
      icon: PaintBucket,
      keywords: 'colour color paper image behind',
      run: async () => {
        const o = await openDialog<Background>((close) => <BackgroundDialog close={close} />);
        if (!o) return;
        const targets = parsePageRange(o.range, state().pages.length) ?? [];
        const ok = await transformDocument('Adding background', (doc) => applyBackground(doc, o, targets));
        if (ok) notify(`Background added to ${targets.length} ${targets.length === 1 ? 'page' : 'pages'}`);
      },
    },
  ],
};

export default feature;
