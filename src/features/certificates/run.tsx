// What the certificate commands do. Loaded on first use (node-forge, the signer and the
// verifier come with it), never at startup.
import { Dialog, PDF_KIND, confirmDialog, docBaseName, getSource, notify, openDialog, saveFile, state, transformDocument, withBusy } from '../app';
import { buildPdf } from '../../engine/export';
import { CreateIdDialog } from './CreateDialog';
import { hooks } from './hooks';
import { removeSignatureFields } from './remove';
import { signPdf } from './sign';
import { SignDialog, type SignRequest } from './SignDialog';
import { docResults, placeBox, signedCount } from './store';
import { findSignatures } from './verify';
import './certificates.css';

function OpenSignedDialog({ close, name }: { close: (open?: boolean) => void; name: string }) {
  return (
    <Dialog
      title="Signed copy saved"
      onClose={() => close(false)}
      onSubmit={() => close(true)}
      submitLabel="Open signed copy"
      cancelLabel="Not now"
      width={420}
    >
      <p className="dialog-text">
        Saved as {name}. Open it to see the signature in the Digital signatures panel. The document you have open now stays as it is.
      </p>
    </Dialog>
  );
}

export async function signWithCertificate() {
  const s = state();
  if (!s.pages.length || s.busy) return;
  const base = await withBusy('Preparing the document', () => buildPdf(s.pages, s.annots, { final: true }));
  if (!base) return;
  const srcIds = [...new Set(s.pages.map((p) => p.srcId))];
  const untouched = srcIds.length === 1 && base === getSource(srcIds[0]).bytes;
  const total = signedCount();
  const req = await openDialog<SignRequest>((close) => <SignDialog close={close} existing={{ total, broken: total && !untouched ? total : 0 }} />);
  if (!req) return;
  let visible: { page: number; rect: [number, number, number, number] } | undefined;
  if (req.visible) {
    const p = await placeBox(req.id.name);
    if (!p) {
      notify('Signing cancelled');
      return;
    }
    visible = p;
  }
  const signed = await withBusy('Signing', async (progress) => {
    const out = await signPdf(base, req.id, { reason: req.reason, location: req.location, visible });
    // check our own work before anything is written to disk
    progress('Checking the signature');
    const mine = (await findSignatures(out)).filter((e) => e.signed).pop();
    const v = mine?.verdict;
    if (!v || v.digestOk !== true || !v.sig?.ok || v.coverage !== 'whole') {
      throw new Error("The new signature did not pass Kagiz's own check, so nothing was saved.");
    }
    return out;
  });
  if (!signed) return;
  const suggestedName = `${docBaseName()}-signed.pdf`;
  const written = hooks.save ? await hooks.save(suggestedName, signed) : await saveFile({ suggestedName, bytes: signed, kind: PDF_KIND });
  if (!written) {
    notify('The signed copy was not saved');
    return;
  }
  const path = typeof written === 'string' ? written : undefined;
  const name = path ? path.split(/[\\/]/).pop()! : suggestedName;
  notify('Document signed');
  const open = await openDialog<boolean>((close) => <OpenSignedDialog close={close} name={name} />);
  if (!open) return;
  await state().openDocs([{ name, bytes: signed, path }], 'replace');
  if (state().docName === name) state().setSidebar('certificates');
}

export async function createDigitalId() {
  await openDialog((close) => <CreateIdDialog close={close} />);
}

export async function removeSignatures() {
  const n = docResults().reduce((k, r) => k + r.result.entries.length, 0);
  const signed = signedCount();
  const ok = await confirmDialog({
    title: 'Remove digital signatures?',
    body:
      (signed
        ? `This removes ${signed === 1 ? 'the certificate signature' : `all ${signed} certificate signatures`}${n > signed ? ' and the empty signature fields' : ''}. `
        : `This removes ${n === 1 ? 'the empty signature field' : `${n} empty signature fields`}. `) +
      'Nobody will be able to check who signed or whether the file changed, and visible signature boxes disappear. You can undo this until you close the document.',
    action: 'Remove digital signatures',
    danger: true,
  });
  if (!ok) return;
  let removed = 0;
  const done = await transformDocument('Removing digital signatures', (doc) => {
    removed = removeSignatureFields(doc);
  });
  if (done) notify(removed === 1 ? 'Signature removed' : 'Signatures removed');
}
