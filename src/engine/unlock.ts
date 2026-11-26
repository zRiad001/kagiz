import { PDFDict, PDFDocument, PDFName, PDFRawStream } from '@cantoo/pdf-lib';

/**
 * Returns an unencrypted copy of a password-protected PDF with its whole structure
 * intact (bookmarks, form fields, attachments). Everything else in the app works on
 * plain bytes; the password is put back when the file is saved (see features/protect).
 *
 * pdf-lib decrypts on load, but the old cross-reference stream and encryption
 * dictionary stay behind as ordinary objects, and its own parser then mistakes the
 * result for an encrypted file again. Removing those two leftovers fixes that.
 */
export async function unlockPdf(bytes: Uint8Array, password: string): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { password, updateMetadata: false });
  const name = (s: string) => PDFName.of(s);
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFRawStream ? obj.dict : obj instanceof PDFDict ? obj : null;
    if (!dict) continue;
    const staleXref = obj instanceof PDFRawStream && dict.get(name('Type')) === name('XRef');
    const encryption = dict.get(name('Filter')) === name('Standard') && dict.has(name('O')) && dict.has(name('U'));
    if (staleXref || encryption) doc.context.delete(ref);
  }
  const plain = await doc.save();
  // Prove the copy is usable before anyone relies on it.
  await PDFDocument.load(plain, { updateMetadata: false });
  return plain;
}
