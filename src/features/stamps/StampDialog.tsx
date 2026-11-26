// The stamp palette: ready-made stamps, the user's own ones, and making a new one.
import { useEffect, useState } from 'react';
import { ImagePlus, Plus, X } from 'lucide-react';
import type { Art } from '../../annot';
import { ArtView, imageUrl } from '../../ui/AnnotLayer';
import { Button, Checkbox, Dialog, IconButton, TextInput, confirmDialog, notify, pickFiles } from '../app';
import { PRESETS, STAMP_COLORS, stampArt, stampDate } from './art';
import { addCustom, customImage, removeCustom, useCustom, type Custom } from './custom';
import { IMAGE_KIND, loadPicture } from './picture';

/** What the palette hands back: a stamp to place. */
export interface Chosen {
  key: string;
  name: string;
  art?: Art;
  custom?: Custom;
}

/** Last stamp placed this session: Enter places it again. */
let lastKey = 'approved';

const COLOR_CHOICES = [
  { value: STAMP_COLORS.red, label: 'Red' },
  { value: STAMP_COLORS.green, label: 'Green' },
  { value: STAMP_COLORS.blue, label: 'Blue' },
];

let lastColor = STAMP_COLORS.red;
let lastDated = false;

function Tile({ label, selected, onPick, onRemove, children }: { label: string; selected: boolean; onPick: () => void; onRemove?: () => void; children: React.ReactNode }) {
  return (
    <span className="stp-tile-wrap">
      <button type="button" className="stp-tile" aria-label={label} title={label} aria-current={selected || undefined} onClick={onPick}>
        {children}
      </button>
      {onRemove && <IconButton icon={X} small label={`Remove ${label}`} className="stp-remove" onClick={onRemove} />}
    </span>
  );
}

export function StampDialog({ close }: { close: (c?: Chosen) => void }) {
  const [arts, setArts] = useState<Record<string, Art>>({});
  const [failed, setFailed] = useState(false);
  const custom = useCustom();
  const [text, setText] = useState('');
  const [color, setColor] = useState(lastColor);
  const [dated, setDated] = useState(lastDated);

  // ready-made and text stamps are drawn from the stamp font, which loads on first use
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const out: Record<string, Art> = {};
        for (const p of PRESETS) out[p.id] = await stampArt(p.spec());
        for (const c of custom) if (c.kind === 'text') out[c.id] = await stampArt({ title: c.title, sub: c.dated ? stampDate().date : undefined, color: c.color });
        if (live) setArts(out);
      } catch (e) {
        console.error(e);
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [custom]);

  const pick = (c: Chosen) => {
    lastKey = c.key;
    close(c);
  };
  const pickKey = (key: string) => {
    const p = PRESETS.find((x) => x.id === key);
    if (p) return pick({ key, name: p.name, art: arts[key] });
    const c = custom.find((x) => x.id === key);
    if (c) return pick({ key, name: c.kind === 'text' ? c.title : c.name, custom: c });
  };

  const addText = async () => {
    const t = text.trim();
    if (!t) return;
    lastColor = color;
    lastDated = dated;
    const c = addCustom({ kind: 'text', title: t, color, dated });
    if (!c) {
      notify('The stamp could not be saved: there is no room left for saved stamps. Remove some first.', 'error');
      return;
    }
    setText('');
    pick({ key: c.id, name: t, custom: c });
  };

  const addImage = async () => {
    const [file] = await pickFiles(IMAGE_KIND);
    if (!file) return;
    try {
      const pic = await loadPicture(file.bytes);
      const c = addCustom({ kind: 'image', name: file.name.replace(/\.[^.]+$/, ''), pic });
      if (!c) {
        notify('The stamp could not be saved: the image is too large to remember. Use a smaller image.', 'error');
        return;
      }
      pick({ key: c.id, name: c.kind === 'image' ? c.name : '', custom: c });
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  };

  const remove = async (c: Custom) => {
    const name = c.kind === 'text' ? c.title : c.name;
    if (await confirmDialog({ title: 'Remove saved stamp?', body: `“${name}” is removed from your stamps. Stamps already placed stay on the pages.`, action: 'Remove stamp', danger: true })) {
      removeCustom(c.id);
    }
  };

  return (
    <Dialog title="Add stamp" onClose={() => close()} onSubmit={() => pickKey(arts[lastKey] || custom.some((c) => c.id === lastKey) ? lastKey : 'approved')} submitLabel="Place stamp" submitDisabled={!arts.approved} width={560}>
      <p className="dialog-text stp-lead">Pick a stamp, then click on the page where it goes. Drag instead of clicking to make it larger.</p>
      <div className="group">
        <div className="group-title">Ready-made</div>
        {failed ? (
          <p className="side-empty">The stamp lettering could not be loaded. Restart the app and try again.</p>
        ) : (
          <div className="stp-grid">
            {PRESETS.map((p) => (
              <Tile key={p.id} label={p.name} selected={lastKey === p.id} onPick={() => arts[p.id] && pickKey(p.id)}>
                {arts[p.id] ? (
                  <span className="stp-art">
                    <ArtView art={arts[p.id]} fit />
                  </span>
                ) : (
                  <span className="stp-loading" />
                )}
              </Tile>
            ))}
          </div>
        )}
      </div>
      <div className="group">
        <div className="group-title">Your stamps</div>
        {custom.length ? (
          <div className="stp-grid">
            {custom.map((c) => {
              const label = c.kind === 'text' ? c.title : c.name;
              const img = c.kind === 'image' ? customImage(c) : null;
              return (
                <Tile key={c.id} label={label} selected={lastKey === c.id} onPick={() => pickKey(c.id)} onRemove={() => void remove(c)}>
                  {img ? (
                    <img className="stp-img" src={imageUrl(img.image)} alt="" />
                  ) : arts[c.id] ? (
                    <span className="stp-art">
                      <ArtView art={arts[c.id]} fit />
                    </span>
                  ) : (
                    <span className="stp-loading" />
                  )}
                </Tile>
              );
            })}
          </div>
        ) : (
          <p className="stp-empty">Stamps you make below are kept here for next time.</p>
        )}
        <div className="stp-make">
          <span
            className="stp-text"
            onKeyDown={(e) => {
              // Enter here makes the stamp instead of placing the selected one
              if (e.key === 'Enter' && text.trim()) {
                e.preventDefault();
                void addText();
              }
            }}
          >
            <TextInput value={text} onChange={setText} placeholder="Text of a new stamp, e.g. Paid" />
          </span>
          <span className="stp-colors" role="radiogroup" aria-label="Stamp colour">
            {COLOR_CHOICES.map((c) => (
              <button key={c.value} type="button" role="radio" className="swatch" aria-checked={color === c.value} aria-label={c.label} title={c.label} style={{ background: c.value }} onClick={() => setColor(c.value)} />
            ))}
          </span>
          <Button icon={Plus} onClick={() => void addText()} disabled={!text.trim() || failed}>
            Make stamp
          </Button>
        </div>
        <div className="stp-make-2">
          <Checkbox checked={dated} onChange={setDated} label="Add the date under the text" />
          <Button icon={ImagePlus} variant="quiet" onClick={() => void addImage()}>
            Make one from an image…
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
