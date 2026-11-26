// Turns a checked signature into plain sentences. Only what was really verified is
// stated as fact; everything Kagiz did not or could not check is said as such.
import { formatWhen } from './sign';
import type { SigEntry } from './verify';

export type Tone = 'ok' | 'bad' | 'warn' | 'info';

export interface Line {
  tone: Tone;
  text: string;
  /** stable key for tests and styling */
  key: 'document' | 'signature' | 'dates' | 'trust' | 'time' | 'problem';
}

export interface Summary {
  tone: Tone;
  title: string;
}

const day = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function signerName(e: SigEntry) {
  return e.cms?.signer?.name || e.name || 'Unknown signer';
}

export function signingTime(e: SigEntry): Date | null {
  return e.cms?.signingTime ?? e.dictTime ?? null;
}

/**
 * `later`: names of signers whose signatures were added to the file after this one
 * (their byte range starts where ours ends), so additions can be explained.
 */
export function describe(e: SigEntry, later: string[] = []): { summary: Summary; lines: Line[] } {
  const v = e.verdict;
  if (!e.signed || !v) return { summary: { tone: 'info', title: 'Empty signature field' }, lines: [] };
  const lines: Line[] = [];
  const cert = e.cms?.signer ?? null;

  // 1. the document bytes
  if (v.digestOk === true && v.coverage === 'whole') lines.push({ key: 'document', tone: 'ok', text: 'Not changed since it was signed' });
  else if (v.digestOk === true && v.coverage === 'added')
    lines.push({
      key: 'document',
      tone: 'warn',
      text: later.length
        ? `Changes were added after this signature, among them the signature by ${later.join(', ')}. The version that was signed is intact.`
        : 'Changes were added after this signature. The version that was signed is intact.',
    });
  else if (v.digestOk === false) lines.push({ key: 'document', tone: 'bad', text: 'Changed after signing' });
  else lines.push({ key: 'problem', tone: v.coverage === 'broken' ? 'bad' : 'warn', text: v.problem ?? 'Kagiz could not check whether the document changed.' });

  // 2. the signature value
  if (v.sig?.ok) lines.push({ key: 'signature', tone: 'ok', text: "The signature matches the signer's certificate" });
  else if (v.sig && v.sig.reason === 'mismatch') lines.push({ key: 'signature', tone: 'bad', text: 'The signature does not match the certificate' });
  else if (v.sig && v.sig.reason === 'unsupported') lines.push({ key: 'signature', tone: 'warn', text: `Kagiz cannot check ${v.sig.what}` });

  // 3. certificate dates
  if (cert) {
    if (v.certValidAtSigning === true)
      lines.push({
        key: 'dates',
        tone: v.certExpiredNow ? 'info' : 'ok',
        text: v.certExpiredNow
          ? `The certificate was valid when this was signed; it expired on ${day(cert.notAfter)}`
          : `The certificate was valid when this was signed (until ${day(cert.notAfter)})`,
      });
    else if (v.certValidAtSigning === false)
      lines.push({
        key: 'dates',
        tone: 'bad',
        text: `The certificate was not valid at the signing time (valid ${day(cert.notBefore)} to ${day(cert.notAfter)})`,
      });
    else lines.push({ key: 'dates', tone: 'info', text: `Certificate valid ${day(cert.notBefore)} to ${day(cert.notAfter)}` });
  }

  // 4. trust: reported, never claimed
  if (cert) {
    if (cert.selfSigned)
      lines.push({ key: 'trust', tone: 'info', text: 'Self-signed: anyone can make a certificate with any name, so this does not prove who signed' });
    else lines.push({ key: 'trust', tone: 'info', text: `Issued by ${cert.issuerName}. Kagiz does not check certificate authorities.` });
  }

  // 5. where the time comes from
  if (e.cms?.hasTimestamp) lines.push({ key: 'time', tone: 'info', text: 'Contains a timestamp from a time server; Kagiz does not check it' });

  const broken =
    v.digestOk === false || (v.sig && !v.sig.ok && v.sig.reason === 'mismatch') || v.coverage === 'broken' || v.certValidAtSigning === false;
  const unchecked = v.digestOk === null || !v.sig || !v.sig.ok;
  let summary: Summary;
  if (broken) summary = { tone: 'bad', title: v.digestOk === false ? 'Changed after signing' : 'Signature is not valid' };
  else if (unchecked) summary = { tone: 'warn', title: 'Could not be fully checked' };
  else if (v.coverage === 'added')
    summary = { tone: 'warn', title: later.length ? 'Signed; later signatures were added' : 'Signed; changes were added later' };
  else summary = { tone: 'ok', title: 'Signed and not changed since' };
  return { summary, lines };
}

/** Signers of the signatures added after `e` in the same file. */
export function laterSigners(e: SigEntry, all: SigEntry[]): string[] {
  const end = e.byteRange && e.byteRange.length === 4 ? e.byteRange[2] + e.byteRange[3] : -1;
  if (end < 0) return [];
  return all
    .filter((o) => o !== e && o.signed && o.byteRange && o.byteRange.length === 4 && o.byteRange[2] + o.byteRange[3] > end)
    .map((o) => signerName(o));
}

export function whenText(e: SigEntry) {
  const t = signingTime(e);
  return t ? formatWhen(t) : 'Signing time unknown';
}
