// What "Sign" does. Loaded on first use (the dialog, the drawing and script-font code).
import { notify, openDialog } from '../app';
import { beginPlacing } from '../../annot';
import type { Picture } from '../stamps/picture';
import { signatureSize } from './make';
import { saveSignature, type SigKind } from './saved';
import { SignDialog, type SignResult } from './SignDialog';
import './sign.css';

/** Arms the placing tool with a signature picture: the next click on a page puts it there. */
export function placeSignature(pic: Picture, kind: SigKind) {
  beginPlacing({ image: pic.image, label: kind === 'signature' ? 'Signature' : 'Initials', size: signatureSize(pic, kind), source: 'sign' });
}

export async function sign() {
  const r = await openDialog<SignResult>((close) => <SignDialog close={close} />);
  if (!r) return;
  if (r.save && !r.reused && !saveSignature(r.kind, r.pic)) {
    notify('The signature could not be saved for next time: there is no room left. Remove a saved one first.', 'error');
  }
  placeSignature(r.pic, r.kind);
}
