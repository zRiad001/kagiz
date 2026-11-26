// The Sign dialog: reuse a saved signature with one click, or make one by drawing,
// typing or picking a photo of it.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Eraser, ImagePlus, Undo2, X } from 'lucide-react';
import { imageUrl } from '../../ui/AnnotLayer';
import { Button, Checkbox, Dialog, Field, IconButton, Segmented, Slider, TextInput, confirmDialog, notify, pickFiles } from '../app';
import { IMAGE_KIND, type Picture } from '../stamps/picture';
import { drawStrokes, scanPicture, scriptFonts, strokesPicture, typedPicture, type Stroke } from './make';
import { removeSignature, savedPicture, useSavedList, type Saved, type SigKind } from './saved';

export interface SignResult {
  pic: Picture;
  kind: SigKind;
  /** remember it for next time */
  save: boolean;
  /** it was a saved one already */
  reused?: boolean;
}

type Method = 'draw' | 'type' | 'image';

const INKS = [
  { value: '#191d1c', label: 'Black ink' },
  { value: '#1d3a8a', label: 'Blue ink' },
];

// remembered for the session
let lastKind: SigKind = 'signature';
let lastMethod: Method = 'draw';
let lastInk = INKS[0].value;
let lastName = '';
let lastFont = '';
let lastSave = true;
let lastLevel = 0.78;

const PAD_W = 488;
const PAD_H = 150;

/** The drawing pad: a pen with smooth strokes. */
function DrawPad({ strokes, setStrokes, ink }: { strokes: Stroke[]; setStrokes: (s: Stroke[]) => void; ink: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef<Stroke | null>(null);
  const dpr = Math.max(1, window.devicePixelRatio || 1) * 1.5;

  const paint = (extra?: Stroke) => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    drawStrokes(ctx, extra ? [...strokes, extra] : strokes, ink, dpr);
  };
  useLayoutEffect(() => paint());

  const at = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * PAD_W) / r.width, y: ((e.clientY - r.top) * PAD_H) / r.height, t: e.timeStamp };
  };
  return (
    <div className="sig-pad">
      <canvas
        ref={canvas}
        width={PAD_W * dpr}
        height={PAD_H * dpr}
        tabIndex={0}
        data-autofocus
        aria-label="Signature drawing area. Draw with the mouse, a pen or a finger"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            /* ignore */
          }
          live.current = [at(e)];
          paint(live.current);
        }}
        onPointerMove={(e) => {
          const s = live.current;
          if (!s) return;
          const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
          for (const ev of events) {
            const p = at(ev as unknown as React.PointerEvent);
            const last = s[s.length - 1];
            if (Math.hypot(p.x - last.x, p.y - last.y) >= 1) s.push(p);
          }
          paint(s);
        }}
        onPointerUp={(e) => {
          if (live.current) setStrokes([...strokes, live.current]);
          live.current = null;
          // Enter now places the signature
          e.currentTarget.closest('dialog')?.querySelector<HTMLElement>('button[type=submit]')?.focus({ preventScroll: true });
        }}
        onPointerCancel={() => {
          live.current = null;
          paint();
        }}
      />
      <span className="sig-line" aria-hidden />
      {!strokes.length && <span className="sig-pad-hint">Sign above the line</span>}
    </div>
  );
}

export function SignDialog({ close }: { close: (r?: SignResult) => void }) {
  const saved = useSavedList();
  const [kind, setKind] = useState<SigKind>(lastKind);
  const [method, setMethod] = useState<Method>(lastMethod);
  const [ink, setInk] = useState(lastInk);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [name, setName] = useState(lastName);
  const [fonts] = useState(scriptFonts);
  const [font, setFont] = useState(fonts.some((f) => f.family === lastFont) ? lastFont : fonts[0].family);
  const [scan, setScan] = useState<{ bmp: ImageBitmap; name: string } | null>(null);
  const [level, setLevel] = useState(lastLevel);
  const [scanPreview, setScanPreview] = useState<Picture | null>(null);
  const [save, setSave] = useState(lastSave);
  const [busy, setBusy] = useState(false);
  const nameBox = useRef<HTMLDivElement>(null);

  // switching to Type puts the cursor in the name box, so Enter places it right away
  useEffect(() => {
    if (method === 'type') nameBox.current?.querySelector('input')?.focus();
  }, [method, kind]);

  const mine = saved.filter((s) => s.kind === kind);
  const word = kind === 'signature' ? 'signature' : 'initials';

  const typed = name;

  useEffect(() => {
    if (!scan) return;
    let live = true;
    void scanPicture(scan.bmp, level).then((p) => live && setScanPreview(p));
    return () => {
      live = false;
    };
  }, [scan, level]);

  const ready = method === 'draw' ? strokes.length > 0 : method === 'type' ? !!typed.trim() : !!scanPreview;

  const remember = () => {
    lastKind = kind;
    lastMethod = method;
    lastInk = ink;
    lastName = name;
    lastFont = font;
    lastSave = save;
    lastLevel = level;
  };

  const submit = async () => {
    if (busy) return;
    // nothing new made yet: Enter places the most recent saved one
    if (!ready) {
      if (mine.length) reuse(mine[0]);
      return;
    }
    setBusy(true);
    try {
      const pic = method === 'draw' ? await strokesPicture(strokes, ink) : method === 'type' ? await typedPicture(typed, font, ink) : scanPreview;
      if (!pic) return;
      remember();
      close({ pic, kind, save });
    } finally {
      setBusy(false);
    }
  };

  const reuse = (s: Saved) => {
    remember();
    close({ pic: savedPicture(s), kind: s.kind, save: false, reused: true });
  };

  const forget = async (s: Saved) => {
    if (await confirmDialog({ title: `Remove saved ${word}?`, body: `It is removed from this list. Copies already placed on pages stay.`, action: `Remove ${word}`, danger: true })) {
      removeSignature(s.id);
    }
  };

  const chooseImage = async () => {
    const [file] = await pickFiles(IMAGE_KIND);
    if (!file) return;
    try {
      const bmp = await createImageBitmap(new Blob([file.bytes as BlobPart]));
      setScan({ bmp, name: file.name });
    } catch {
      notify('This file is not an image. Use a PNG or JPG photo or scan of your signature.', 'error');
    }
  };

  return (
    <Dialog
      title={kind === 'signature' ? 'Sign' : 'Add initials'}
      onClose={() => close()}
      onSubmit={() => void submit()}
      submitLabel={kind === 'signature' ? 'Place signature' : 'Place initials'}
      submitDisabled={(!ready && !mine.length) || busy}
      width={560}
      footerStart={<Checkbox checked={save} onChange={setSave} label="Save for next time" />}
    >
      <div className="sig-top">
        <Segmented
          label="What to place"
          value={kind}
          onChange={(v) => setKind(v)}
          options={[
            { value: 'signature', label: 'Signature' },
            { value: 'initials', label: 'Initials' },
          ]}
        />
      </div>

      {mine.length > 0 && (
        <div className="group">
          <div className="group-title">Your saved {kind === 'signature' ? 'signatures' : 'initials'}: click one to place it</div>
          <div className="sig-saved">
            {mine.map((s) => (
              <span key={s.id} className="sig-saved-item">
                <button type="button" className="sig-saved-btn" title={`Place this ${kind}`} aria-label={`Place saved ${kind}`} onClick={() => reuse(s)}>
                  <img src={imageUrl(savedPicture(s).image)} alt="" />
                </button>
                <IconButton icon={X} small label={`Remove this saved ${kind}`} className="sig-forget" onClick={() => void forget(s)} />
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="group">
        <div className="sig-head">
          <div className="group-title">{mine.length ? `Or make a new one` : `Make your ${word}`}</div>
          <Segmented
            label="How to make it"
            value={method}
            onChange={setMethod}
            options={[
              { value: 'draw', label: 'Draw' },
              { value: 'type', label: 'Type' },
              { value: 'image', label: 'Image' },
            ]}
          />
        </div>

        {method === 'draw' && (
          <>
            <DrawPad strokes={strokes} setStrokes={setStrokes} ink={ink} />
            <div className="sig-tools">
              <span className="swatch-row" role="radiogroup" aria-label="Ink colour">
                {INKS.map((c) => (
                  <button key={c.value} type="button" role="radio" className="swatch" style={{ background: c.value }} aria-checked={ink === c.value} aria-label={c.label} title={c.label} onClick={() => setInk(c.value)} />
                ))}
              </span>
              <span className="sig-tools-end">
                <Button icon={Undo2} variant="quiet" disabled={!strokes.length} onClick={() => setStrokes(strokes.slice(0, -1))}>
                  Undo stroke
                </Button>
                <Button icon={Eraser} variant="quiet" disabled={!strokes.length} onClick={() => setStrokes([])}>
                  Clear
                </Button>
              </span>
            </div>
          </>
        )}

        {method === 'type' && (
          <>
            <div className="sig-name" ref={nameBox}>
              <Field label={kind === 'signature' ? 'Your name' : 'Your initials'}>
                <TextInput value={name} onChange={setName} placeholder={kind === 'signature' ? 'e.g. Rəşad Əliyev' : 'e.g. RƏ'} />
              </Field>
            </div>
            <div className="sig-fonts" role="radiogroup" aria-label="Handwriting style">
              {fonts.map((f) => (
                <button key={f.family} type="button" role="radio" className="sig-font" aria-checked={font === f.family} title={f.label} onClick={() => setFont(f.family)}>
                  <span style={{ fontFamily: `${f.family}, cursive`, color: ink }}>{typed.trim() || (kind === 'signature' ? 'Your name' : 'AB')}</span>
                </button>
              ))}
            </div>
            <div className="sig-tools">
              <span className="swatch-row" role="radiogroup" aria-label="Ink colour">
                {INKS.map((c) => (
                  <button key={c.value} type="button" role="radio" className="swatch" style={{ background: c.value }} aria-checked={ink === c.value} aria-label={c.label} title={c.label} onClick={() => setInk(c.value)} />
                ))}
              </span>
            </div>
          </>
        )}

        {method === 'image' && (
          <>
            <div className="sig-scan">
              {scanPreview ? (
                <img src={imageUrl(scanPreview.image)} alt={`Your ${word}, background removed`} />
              ) : (
                <span className="sig-pad-hint">A photo or scan of your {word} on white paper</span>
              )}
            </div>
            <div className="sig-tools">
              <Button icon={ImagePlus} onClick={() => void chooseImage()}>
                {scan ? 'Choose another image…' : 'Choose image…'}
              </Button>
              {scan && (
                <label className="sig-level">
                  <span>Remove background</span>
                  <Slider label="How much of the background to remove" value={Math.round(level * 100)} min={50} max={95} onChange={(v) => setLevel(v / 100)} />
                </label>
              )}
            </div>
          </>
        )}
      </div>

      <p className="sig-note">
        This places a picture of your {word} on the page. It is not a certificate-based digital signature and does not prove who signed.
      </p>
    </Dialog>
  );
}
