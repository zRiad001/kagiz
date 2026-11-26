import { useState } from 'react';
import { ImagePlus } from 'lucide-react';
import { degrees, type PDFDocument } from '@cantoo/pdf-lib';
import { Button, Dialog, Field, Segmented, Select, TextInput, MM, notify, openDialog, parsePageRange, pickFiles, state, transformDocument } from '../app';
import { ColorField, Num, IMAGE_KIND, PagePreview, RangeField, SliderField, Split, colorOf, embedNoto, imageKind, originFor, overlay, selectedRangeText, turnedBox } from './lib';

type Position = 'center' | 'tiled' | 'tl' | 'tr' | 'bl' | 'br';

export interface WatermarkOptions {
  kind: 'text' | 'image';
  text: string;
  size: number;
  color: string;
  opacity: number;
  rotation: number;
  position: Position;
  layer: 'front' | 'back';
  scale: number;
  image: { name: string; bytes: Uint8Array } | null;
}

const POSITIONS: { value: Position; label: string }[] = [
  { value: 'center', label: 'Centre' },
  { value: 'tiled', label: 'Tiled across the page' },
  { value: 'tl', label: 'Top left corner' },
  { value: 'tr', label: 'Top right corner' },
  { value: 'bl', label: 'Bottom left corner' },
  { value: 'br', label: 'Bottom right corner' },
];

/** Draws the watermark on the given pages of `doc`. Used by the real action and by the preview. */
export async function applyWatermark(doc: PDFDocument, o: WatermarkOptions, targets: number[]) {
  const font = o.kind === 'text' ? await embedNoto(doc) : null;
  let img = null;
  if (o.kind === 'image' && o.image) {
    const type = imageKind(o.image.bytes);
    if (!type) throw new Error('This image is not a PNG or JPG file.');
    img = type === 'png' ? await doc.embedPng(o.image.bytes) : await doc.embedJpg(o.image.bytes);
  }
  const color = colorOf(o.color);
  const opacity = o.opacity / 100;

  for (const i of targets) {
    overlay(doc.getPage(i), o.layer, (vw, vh) => {
      const page = doc.getPage(i);
      let w: number;
      let h: number;
      if (font) {
        w = font.widthOfTextAtSize(o.text, o.size);
        h = o.size * 0.72;
      } else {
        w = (vw * o.scale) / 100;
        h = img ? (w * img.height) / img.width : w;
      }
      const draw = (cx: number, cy: number) => {
        const at = originFor(cx, cy, w, h, o.rotation);
        if (font) page.drawText(o.text, { x: at.x, y: at.y, size: o.size, font, color, opacity, rotate: degrees(o.rotation) });
        else if (img) page.drawImage(img, { x: at.x, y: at.y, width: w, height: h, opacity, rotate: degrees(o.rotation) });
      };
      const box = turnedBox(w, h, o.rotation);
      const edge = 12 * MM;
      if (o.position === 'center') draw(vw / 2, vh / 2);
      else if (o.position === 'tiled') {
        const sx = box.w * 1.2 + 14;
        const sy = box.h * 1.2 + 14;
        const cols = Math.min(30, Math.ceil(vw / sx) + 2);
        const rows = Math.min(30, Math.ceil(vh / sy) + 2);
        for (let r = -rows; r <= rows; r++) {
          for (let c = -cols; c <= cols; c++) {
            const cx = vw / 2 + c * sx + (Math.abs(r) % 2 ? sx / 2 : 0);
            const cy = vh / 2 + r * sy;
            if (cx > -box.w && cx < vw + box.w && cy > -box.h && cy < vh + box.h) draw(cx, cy);
          }
        }
      } else {
        const cx = o.position.endsWith('l') ? edge + box.w / 2 : vw - edge - box.w / 2;
        const cy = o.position.startsWith('t') ? vh - edge - box.h / 2 : edge + box.h / 2;
        draw(cx, cy);
      }
    });
  }
}

let last: WatermarkOptions & { range: string } = {
  kind: 'text',
  text: 'DRAFT',
  size: 96,
  color: '#7a8480',
  opacity: 30,
  rotation: 45,
  position: 'center',
  layer: 'front',
  scale: 50,
  image: null,
  range: '',
};

function WatermarkDialog({ close }: { close: (o?: typeof last) => void }) {
  const count = state().pages.length;
  const [o, setO] = useState(() => ({ ...last, range: selectedRangeText() }));
  const set = <K extends keyof typeof last>(k: K, v: (typeof last)[K]) => setO((p) => ({ ...p, [k]: v }));
  const targets = parsePageRange(o.range, count);
  const ready = !!targets?.length && (o.kind === 'text' ? o.text.trim().length > 0 && o.size > 0 : !!o.image);

  const choose = async () => {
    const [file] = await pickFiles(IMAGE_KIND, false);
    if (!file) return;
    if (!imageKind(file.bytes)) return notify('That file is not a PNG or JPG image. Choose another one.', 'error');
    set('image', { name: file.name, bytes: file.bytes });
  };

  return (
    <Dialog
      title="Add watermark"
      width={700}
      onClose={() => close()}
      onSubmit={() => {
        last = o;
        close(o);
      }}
      submitLabel="Add watermark"
      submitDisabled={!ready}
    >
      <Split
        preview={
          <PagePreview
            index={targets?.[0] ?? 0}
            deps={[JSON.stringify({ ...o, image: o.image?.name })]}
            build={(doc) => (ready ? applyWatermark(doc, o, [0]) : undefined)}
          />
        }
      >
        <Field label="Watermark">
          <Segmented
            label="Watermark type"
            value={o.kind}
            onChange={(v) => set('kind', v)}
            options={[
              { value: 'text', label: 'Text' },
              { value: 'image', label: 'Image' },
            ]}
          />
        </Field>
        {o.kind === 'text' ? (
          <>
            <Field label="Text">
              <TextInput value={o.text} onChange={(v) => set('text', v)} autoFocus invalid={!o.text.trim()} />
            </Field>
            <Field label="Font size">
              <Num value={o.size} onChange={(v) => set('size', v)} min={6} max={400} unit="pt" label="Font size" />
            </Field>
            <ColorField value={o.color} onChange={(v) => set('color', v)} />
          </>
        ) : (
          <>
            <Field label="Image" hint={o.image ? undefined : 'Choose a PNG or JPG file'}>
              <Button icon={ImagePlus} onClick={choose}>
                {o.image ? 'Change image' : 'Choose image'}
              </Button>
              {o.image && <span className="dt-file">{o.image.name}</span>}
            </Field>
            <SliderField label="Size" value={o.scale} onChange={(v) => set('scale', v)} min={5} max={100} unit="%" />
          </>
        )}
        <SliderField label="Opacity" value={o.opacity} onChange={(v) => set('opacity', v)} min={5} max={100} unit="%" />
        <SliderField label="Rotation" value={o.rotation} onChange={(v) => set('rotation', v)} min={-90} max={90} unit="°" />
        <Field label="Position">
          <Select value={o.position} onChange={(v) => set('position', v)} options={POSITIONS} />
        </Field>
        <Field label="Place it">
          <Segmented
            label="Layer"
            value={o.layer}
            onChange={(v) => set('layer', v)}
            options={[
              { value: 'front', label: 'In front of content' },
              { value: 'back', label: 'Behind content' },
            ]}
          />
        </Field>
        <RangeField value={o.range} onChange={(v) => set('range', v)} count={count} />
      </Split>
    </Dialog>
  );
}

export async function addWatermark() {
  const o = await openDialog<typeof last>((close) => <WatermarkDialog close={close} />);
  if (!o) return;
  const targets = parsePageRange(o.range, state().pages.length) ?? [];
  const ok = await transformDocument('Adding watermark', (doc) => applyWatermark(doc, o, targets));
  if (ok) notify(`Watermark added to ${targets.length} ${targets.length === 1 ? 'page' : 'pages'}`);
}
