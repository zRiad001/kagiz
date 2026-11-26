// The full implementation, loaded the first time one of this feature's commands runs.
// index.tsx holds the same command metadata and calls run() from here by id.
// Export all images: the pictures embedded in the pages, saved as files in their
// original encoding where possible (JPEG stays .jpg, everything else becomes .png).
import { useEffect, useMemo, useState } from 'react';
import { Images } from 'lucide-react';
import type { Feature } from '../api';
import {
  Button,
  Checkbox,
  Dialog,
  docBaseName,
  Field,
  notify,
  NumberInput,
  openDialog,
  parsePageRange,
  saveFile,
  saveFiles,
  TextInput,
  useStore,
  withBusy,
} from '../app';
import { findPictures, pictureFile, pictureRenderer, type Found, type Picture } from './find';
import './extract-images.css';

const last = { range: '', minSize: 32 };

interface Prepared {
  found: Found;
  render: (p: Picture, maxSide?: number) => Promise<HTMLCanvasElement>;
  close: () => void;
}

const pagesText = (ps: number[]) => {
  const s = [...ps].sort((a, b) => a - b).map((p) => p + 1);
  return `${s.length === 1 ? 'page' : 'pages'} ${s.length > 4 ? `${s.slice(0, 4).join(', ')}…` : s.join(', ')}`;
};

function Thumb({ p, prep }: { p: Picture; prep: Prepared }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    (async () => {
      if (p.jpeg) {
        const f = await pictureFile(prep.found, p, prep.render);
        made = URL.createObjectURL(new Blob([f.bytes.slice().buffer], { type: 'image/jpeg' }));
        if (live) setUrl(made);
      } else {
        const c = await prep.render(p, 160);
        if (live) setUrl(c.toDataURL('image/png'));
      }
    })().catch(() => live && setUrl(''));
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [p, prep]);
  return <span className="xi-img">{url ? <img src={url} alt="" draggable={false} /> : url === '' ? <span className="xi-none">No preview</span> : null}</span>;
}

function ExportDialog({ prep, close }: { prep: Prepared; close: (list?: Picture[]) => void }) {
  const count = useStore((s) => s.pages.length);
  const [range, setRange] = useState(last.range);
  const [minSize, setMinSize] = useState(last.minSize);
  const [off, setOff] = useState<Set<string>>(new Set());
  const pages = useMemo(() => parsePageRange(range, count), [range, count]);
  const inRange = useMemo(() => {
    if (!pages) return [];
    const set = new Set(pages);
    return prep.found.pictures.filter((p) => p.pages.some((i) => set.has(i)));
  }, [pages, prep]);
  const big = inRange.filter((p) => p.width >= minSize && p.height >= minSize);
  const small = inRange.length - big.length;
  const chosen = big.filter((p) => !off.has(p.id));
  const toggle = (id: string, on: boolean) =>
    setOff((s) => {
      const n = new Set(s);
      if (on) n.delete(id);
      else n.add(id);
      return n;
    });

  let summary: string;
  if (!pages) summary = 'Check the page range.';
  else if (!inRange.length) summary = 'There are no pictures on these pages.';
  else {
    summary = `${big.length} ${big.length === 1 ? 'picture' : 'pictures'}`;
    if (small) summary += ` (${small} smaller than ${minSize} px left out)`;
    if (big.length && chosen.length !== big.length) summary += `, ${chosen.length} chosen`;
    summary += '.';
  }

  return (
    <Dialog
      title="Export all images"
      onClose={() => close()}
      onSubmit={() => {
        Object.assign(last, { range, minSize });
        close(chosen);
      }}
      submitLabel={chosen.length === 1 ? 'Save 1 image' : `Save ${chosen.length} images`}
      submitDisabled={!chosen.length || !pages}
      width={600}
      footerStart={
        big.length > 1 ? (
          <Button variant="quiet" onClick={() => setOff(chosen.length ? new Set(big.map((p) => p.id)) : new Set())}>
            {chosen.length ? 'Choose none' : 'Choose all'}
          </Button>
        ) : undefined
      }
    >
      <Field label="Pages" hint="e.g. 1-3, 5, 8-  ·  Empty means all pages">
        <TextInput value={range} onChange={setRange} placeholder={`All ${count} pages`} invalid={!pages} />
      </Field>
      <Field label="Skip smaller than" hint="Leaves out icons, bullets and lines">
        <NumberInput value={minSize} onChange={(v) => setMinSize(Math.max(0, Math.round(v)))} min={0} step={8} unit="px" />
      </Field>
      <p className="xi-summary" role="status">
        {summary}
        {prep.found.inline > 0 && ` ${prep.found.inline} small ${prep.found.inline === 1 ? 'picture is' : 'pictures are'} part of the page drawing and cannot be saved separately.`}
      </p>
      {big.length > 0 && (
        <ul className="xi-grid">
          {big.map((p) => (
            <li key={p.id} className={off.has(p.id) ? 'is-off' : ''}>
              <div className="xi-card">
                <span className="xi-hit" onClick={() => toggle(p.id, off.has(p.id))} aria-hidden>
                  <Thumb p={p} prep={prep} />
                </span>
                <span className="xi-meta">
                  <Checkbox checked={!off.has(p.id)} onChange={(on) => toggle(p.id, on)} label={`${p.width} × ${p.height}`} />
                  <span className="xi-sub">
                    {p.jpeg ? 'JPEG' : p.kind === 'Bitmap' || p.kind === 'Mask' ? 'Saved as PNG' : `${p.kind}, saved as PNG`} · {pagesText(p.pages)}
                  </span>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

async function run() {
  const count = useStore.getState().pages.length;
  const prep = await withBusy('Looking for pictures', async () => {
    const found = await findPictures(Array.from({ length: count }, (_, i) => i));
    const r = await pictureRenderer(
      found,
      found.pictures.filter((p) => !p.jpeg),
    );
    return { found, ...r } as Prepared;
  });
  if (!prep) return;
  try {
    if (!prep.found.pictures.length) {
      notify('This document has no embedded pictures to export. Pages made only of text and drawings have none.');
      return;
    }
    const list = await openDialog<Picture[]>((close) => <ExportDialog prep={prep} close={close} />);
    if (!list?.length) return;
    const base = docBaseName();
    const files = await withBusy('Exporting images', async (progress) => {
      const out: { name: string; bytes: Uint8Array }[] = [];
      const perPage = new Map<number, number>();
      for (const [k, p] of list.entries()) {
        if (list.length > 4) progress(`Exporting image ${k + 1} of ${list.length}`);
        const f = await pictureFile(prep.found, p, (x) => prep.render(x));
        const pg = Math.min(...p.pages);
        const n = (perPage.get(pg) ?? 0) + 1;
        perPage.set(pg, n);
        out.push({ name: `${base}-p${pg + 1}-${n}.${f.ext}`, bytes: f.bytes });
      }
      return out;
    });
    if (!files?.length) return;
    let ok: boolean | string;
    if (files.length === 1) {
      const png = files[0].name.endsWith('.png');
      ok = await saveFile({
        suggestedName: files[0].name,
        bytes: files[0].bytes,
        kind: png ? { description: 'PNG image', extensions: ['png'], mime: 'image/png' } : { description: 'JPEG image', extensions: ['jpg', 'jpeg'], mime: 'image/jpeg' },
      });
    } else ok = await saveFiles(files, `${base} images`);
    if (ok) notify(files.length === 1 ? 'Image saved' : `Saved ${files.length} images`);
  } finally {
    prep.close();
  }
}

const feature: Feature = {
  id: 'extract-images',
  commands: [
    {
      id: 'extract-images.run',
      title: 'Export all images',
      description: 'Save the pictures inside the pages as separate files',
      group: 'convert',
      icon: Images,
      keywords: 'extract pictures photos images save jpg png embedded',
      run,
    },
  ],
};

export default feature;
