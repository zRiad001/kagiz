// What the stamp commands do. Loaded on first use (dialog, stamp artwork with its
// Noto Bold font, picture decoding), never at startup.
import { notify, openDialog, pageProxy, pickFiles, state } from '../app';
import { beginPlacing, bounds, COLORS, newId, ui, type Annot } from '../../annot';
import { stampArt, stampDate } from './art';
import { customImage } from './custom';
import { IMAGE_KIND, loadPicture, placedSize, type Picture } from './picture';
import { StampDialog, type Chosen } from './StampDialog';
import './stamps.css';

export { loadPicture };
/** Arms the image tool with a picture: the next click on a page places it. */
export function placePicture(pic: Picture, label = 'Image stamp', source: 'image' | 'stamp' = 'image') {
  beginPlacing({ image: pic.image, label, size: placedSize(pic), source });
}

/** Asks for an image file, then waits for a click on the page. */
export async function addImage() {
  const [file] = await pickFiles(IMAGE_KIND);
  if (!file) return;
  try {
    placePicture(await loadPicture(file.bytes));
  } catch (e) {
    notify((e as Error).message, 'error');
  }
}

/** Puts a picture straight onto the middle of the page in view (paste), selected. */
export async function dropPictureInView(pic: Picture, label = 'Image stamp') {
  const s = state();
  const index = Math.min(Math.max(0, s.current), s.pages.length - 1);
  const page = s.pages[index];
  if (!page) return;
  const proxy = await pageProxy(index);
  const vp = proxy.getViewport({ scale: 1, rotation: (proxy.rotate + page.rot) % 360 });
  let [w, h] = placedSize(pic);
  const fit = Math.min(1, (vp.width * 0.6) / w, (vp.height * 0.6) / h);
  w *= fit;
  h *= fit;
  const left = (vp.width - w) / 2;
  const top = (vp.height - h) / 2;
  const box = bounds([...vp.convertToPdfPoint(left, top), ...vp.convertToPdfPoint(left + w, top + h)]);
  const st = ui().styles.stamp;
  const a: Annot = {
    id: newId(),
    pageKey: page.key,
    kind: 'stamp',
    color: COLORS[5],
    width: 0,
    ...(st.opacity < 1 ? { opacity: st.opacity } : {}),
    box,
    rot: vp.rotation,
    label,
    image: pic.image,
  };
  if (s.mode !== 'read') s.setMode('read');
  s.setTool('select');
  s.addAnnot(a);
  state().selectAnnot(a.id);
}

/** Arms the stamp tool with a chosen stamp. */
export async function placeStamp(c: Chosen) {
  if (c.custom?.kind === 'image') {
    placePicture(customImage(c.custom), c.name, 'stamp');
    return;
  }
  let art = c.art;
  if (c.custom?.kind === 'text') {
    art = await stampArt({ title: c.custom.title, sub: c.custom.dated ? stampDate().date : undefined, color: c.custom.color });
  } else if (c.key === 'date-time') {
    // the clock is read when the stamp is picked, not when the palette opened
    const { date, time } = stampDate();
    art = await stampArt({ title: date, sub: time, color: c.art?.paths[0]?.fill ?? '#1f4fa8' });
  }
  if (!art) return;
  // stamps are drawn at their real size; a little smaller reads better on A4
  const k = 0.85;
  beginPlacing({ art, label: `${c.name} stamp`, size: [art.w * k, art.h * k], source: 'stamp' });
}

export async function openPalette() {
  const c = await openDialog<Chosen>((close) => <StampDialog close={close} />);
  if (c) await placeStamp(c);
}
