import { useEffect } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  ImagePlus,
  Italic,
  Link2,
  MousePointerClick,
  PencilLine,
  Replace,
  Trash2,
  Type,
} from 'lucide-react';
import { Button, IconButton, notify, pickFiles, state, useStore } from '../app';
import { changeImage, commitDraft, deleteBlock, draftFont, imageOf, blockOf } from './actions';
import { loadFaces } from './faces';
import { focusDraft } from './Layer';
import { ModeHint } from '../redact/ModeHint';
import { EDIT, IMAGE, isEcTool, LINK, TEXT, useEc, type EcTool } from './store';
import '../redact/modebar.css';
import './edit-content.css';

const PICTURE = { description: 'Picture (PNG or JPEG)', extensions: ['png', 'jpg', 'jpeg'] };

/** Reads a picked file as a placeable picture, or says why it cannot be used. */
async function readPicture(): Promise<{ name: string; bytes: Uint8Array; png: boolean; w: number; h: number; url: string } | null> {
  const [file] = await pickFiles(PICTURE, false);
  if (!file) return null;
  const b = file.bytes;
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const jpg = b[0] === 0xff && b[1] === 0xd8;
  if (!png && !jpg) {
    notify(`${file.name} is not a PNG or JPEG picture. Choose a .png or .jpg file.`, 'error');
    return null;
  }
  const blob = new Blob([b.slice().buffer], { type: png ? 'image/png' : 'image/jpeg' });
  try {
    const bmp = await createImageBitmap(blob);
    const out = { name: file.name, bytes: b, png, w: bmp.width, h: bmp.height, url: URL.createObjectURL(blob) };
    bmp.close();
    return out;
  } catch {
    notify(`${file.name} could not be read as a picture.`, 'error');
    return null;
  }
}

/** Switches the tool inside the mode, finishing an open text box first. */
export async function switchTool(t: EcTool) {
  if (useEc.getState().draft) await commitDraft();
  const st = useEc.getState();
  if (t === IMAGE) {
    const pic = await readPicture();
    if (!pic) return;
    if (st.pending) URL.revokeObjectURL(st.pending.url);
    st.set({ pending: pic, sel: null });
  } else st.set({ sel: null });
  if (t !== IMAGE) st.set({ last: t });
  const s = state();
  if (s.mode !== 'read') s.setMode('read');
  s.setTool(t);
}

export async function replaceSelectedImage() {
  const sel = useEc.getState().sel;
  if (sel?.kind !== 'image') return;
  const pic = await readPicture();
  if (!pic) return;
  URL.revokeObjectURL(pic.url);
  await changeImage(sel.pageKey, sel.id, { kind: 'replace', bytes: pic.bytes, png: pic.png });
}

export function deleteSelection() {
  const sel = useEc.getState().sel;
  if (!sel) return;
  if (sel.kind === 'image') void changeImage(sel.pageKey, sel.id, { kind: 'delete' });
  else void deleteBlock(sel.pageKey, sel.id);
}

/** Deletes the block whose text box is open (without redrawing it first). */
async function deleteDraftBlock() {
  const d = useEc.getState().draft;
  if (d?.kind !== 'block' || !d.blockId) return;
  useEc.getState().set({ draft: null });
  await deleteBlock(d.pageKey, d.blockId);
}

function Format() {
  const draft = useEc((s) => s.draft);
  const base = useEc((s) => s.style);
  const s = draft?.style ?? base;
  const set = (p: Partial<typeof s>, refocus = true) => {
    useEc.getState().setStyle(p);
    if (refocus) focusDraft();
  };
  return (
    <span className="ec-format" role="group" aria-label="Text formatting">
      <label className="ec-size" title="Font size">
        <input
          className="input mode-num"
          type="number"
          min={4}
          max={200}
          step={0.5}
          aria-label="Font size in points"
          value={s.size}
          onChange={(e) => {
            const v = e.target.valueAsNumber;
            if (Number.isFinite(v) && v >= 1 && v <= 400) set({ size: v }, false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              focusDraft();
            }
          }}
        />
        <span className="number-unit">pt</span>
      </label>
      <label className="ec-color" title="Text colour" style={{ ['--swatch' as string]: s.color }}>
        <input type="color" aria-label="Text colour" value={s.color} onChange={(e) => set({ color: e.target.value }, false)} onBlur={() => focusDraft()} />
      </label>
      <IconButton icon={Bold} label="Bold" small pressed={s.bold} onClick={() => set({ bold: !s.bold })} />
      <IconButton icon={Italic} label="Italic" small pressed={s.italic} onClick={() => set({ italic: !s.italic })} />
      <span className="sep" aria-hidden />
      <IconButton icon={AlignLeft} label="Align left" small pressed={s.align === 'left'} onClick={() => set({ align: 'left' })} />
      <IconButton icon={AlignCenter} label="Centre" small pressed={s.align === 'center'} onClick={() => set({ align: 'center' })} />
      <IconButton icon={AlignRight} label="Align right" small pressed={s.align === 'right'} onClick={() => set({ align: 'right' })} />
    </span>
  );
}

/** One short sentence for the bar, and (when there is more to say) the full text for its tooltip. */
function hintFor(tool: string): { text: string; title?: string } {
  const st = useEc.getState();
  const d = st.draft;
  if (d) {
    const f = draftFont(d);
    if (f && !f.exact)
      return {
        text: 'This text will be covered, not removed.',
        title: `This text cannot be removed exactly (${f.why}). It will be covered, and the old text stays inside the file.`,
      };
    if (f) return { text: 'Esc or a click outside finishes.', title: `${f.substitutedFor ? `Font: Noto Sans instead of ${f.substitutedFor}` : `Font: ${f.font}`}. Esc or a click outside finishes.` };
    return { text: 'Enter adds a line. Esc finishes.' };
  }
  if (st.sel?.kind === 'image') {
    const im = imageOf(st.sel.pageKey, st.sel.id);
    if (im && !im.removable) return { text: 'This picture cannot be changed here.', title: `This picture cannot be changed here: ${im.why}.` };
    return { text: 'Drag to move or resize. Delete removes it.' };
  }
  if (st.sel?.kind === 'block') return { text: blockOf(st.sel.pageKey, st.sel.id) ? 'Click to edit it, or press Delete.' : '' };
  if (tool === TEXT) return { text: 'Click where the text should start.' };
  if (tool === IMAGE) return { text: 'Click to place it, or drag to set its size.' };
  if (tool === LINK) return { text: 'Drag over the area for the link.' };
  return { text: 'Click text to edit it, a picture to move it.' };
}

export function EcBar() {
  const tool = useStore((s) => s.tool);
  const mode = useStore((s) => s.mode);
  const hasDoc = useStore((s) => s.pages.length > 0);
  const draft = useEc((s) => s.draft);
  const sel = useEc((s) => s.sel);
  useEc((s) => s.pending);
  const active = isEcTool(tool);

  useEffect(() => {
    if (active) void loadFaces();
  }, [active]);

  useEffect(() => {
    if (active && (mode !== 'read' || !hasDoc)) state().setTool('select');
  }, [active, mode, hasDoc]);

  // leaving the mode finishes the open text box and forgets the selection
  useEffect(() => {
    if (active) return;
    const st = useEc.getState();
    if (st.draft) void commitDraft();
    if (st.pending) URL.revokeObjectURL(st.pending.url);
    st.set({ sel: null, pending: null });
  }, [active]);

  // Esc finishes the current edit first, then leaves the mode; Delete removes the selection
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const st = useEc.getState();
      const t = e.target as HTMLElement | null;
      const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || !!t?.isContentEditable;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (st.draft) void commitDraft();
        else if (useStore.getState().tool === IMAGE && st.pending) {
          URL.revokeObjectURL(st.pending.url);
          st.set({ pending: null });
          state().setTool(EDIT);
        } else if (st.sel) st.set({ sel: null });
        else if (typing && t && !t.classList.contains('ec-draft')) t.blur();
        else state().setTool('select');
        return;
      }
      if (typing) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && st.sel) {
        e.preventDefault();
        e.stopPropagation();
        deleteSelection();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);

  // a click outside the open text box finishes it; on the page that click does nothing else
  useEffect(() => {
    if (!draft) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || t.closest('.ec-draft, .mode-bar, dialog, .menu')) return;
      if (t.closest('.ec-layer')) {
        e.preventDefault();
        e.stopPropagation();
      }
      void commitDraft();
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [draft]);

  if (!active || mode !== 'read' || !hasDoc) return null;

  const showFormat = tool === TEXT || !!draft;
  const blockDraft = draft?.kind === 'block';
  const hint = hintFor(tool);

  return (
    <div className="mode-bar ec-bar" role="toolbar" aria-label="Edit content">
      <span className="mode-title" title={hint.title ?? hint.text}>
        <PencilLine size={17} aria-hidden />
        Edit
      </span>
      <span className="sep" aria-hidden />
      <Button variant="quiet" className="mode-tool" icon={MousePointerClick} aria-pressed={tool === EDIT} onClick={() => void switchTool(EDIT)} title="Edit text and pictures already on the page">
        Edit text and images
      </Button>
      <Button variant="quiet" className="mode-tool" icon={Type} aria-pressed={tool === TEXT} onClick={() => void switchTool(TEXT)} title="Type new text on the page">
        Add text
      </Button>
      <Button variant="quiet" className="mode-tool" icon={ImagePlus} aria-pressed={tool === IMAGE} onClick={() => void switchTool(IMAGE)} title="Place a PNG or JPEG picture on the page">
        Add image
      </Button>
      <Button variant="quiet" className="mode-tool" icon={Link2} aria-pressed={tool === LINK} onClick={() => void switchTool(LINK)} title="Make an area of the page open a web address or go to a page">
        Add link
      </Button>
      <span className="sep" aria-hidden />
      {showFormat && <Format />}
      {sel?.kind === 'image' && imageOf(sel.pageKey, sel.id)?.removable && (
        <Button variant="quiet" icon={Replace} onClick={() => void replaceSelectedImage()}>
          Replace image…
        </Button>
      )}
      {(sel || blockDraft) && (
        <Button variant="quiet" className="ec-delete" icon={Trash2} onClick={() => (blockDraft ? void deleteDraftBlock() : deleteSelection())}>
          Delete
        </Button>
      )}
      <ModeHint text={hint.text} title={hint.title} />
      <span className="sep" aria-hidden />
      <Button variant="quiet" onClick={() => state().setTool('select')} title="Done (Esc)">
        Done
      </Button>
    </div>
  );
}
