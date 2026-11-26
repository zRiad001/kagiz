// Signs a PDF with a digital ID: adds a signature field and a /Sig dictionary with a
// /ByteRange placeholder and an empty /Contents, writes the file without object
// streams (so both are plain bytes), then hashes everything except /Contents and
// patches in the detached CMS signature (SHA-256, adbe.pkcs7.detached).
//
// When the file already has signatures, the new one is appended as an incremental
// update so the earlier ones keep covering exactly the bytes they signed.
import forge from 'node-forge';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString, type PDFFont } from '@cantoo/pdf-lib';
import { embedTextFont, loadFont } from '../../engine/fonts';
import { fromBin, toBin, type Identity } from './identity';
import { findSignatures } from './verify';

export interface SignOptions {
  reason?: string;
  location?: string;
  /** visible box: page index in the document and rectangle in that page's user space */
  visible?: { page: number; rect: [number, number, number, number] };
  /** for tests; default now */
  date?: Date;
}

const PH = 9999999999;
const PH_RE = /\/ByteRange\s*\[\s*0\s+9999999999\s+9999999999\s+9999999999\s*\]/g;

/* ---------- CMS ---------- */

const { asn1 } = forge;
const A = asn1.Class.UNIVERSAL;
const T = asn1.Type;
const seq = (v: forge.asn1.Asn1[]) => asn1.create(A, T.SEQUENCE, true, v);
const set = (v: forge.asn1.Asn1[]) => asn1.create(A, T.SET, true, v);
const oidN = (o: string) => asn1.create(A, T.OID, false, asn1.oidToDer(o).getBytes());
const nul = () => asn1.create(A, T.NULL, false, '');
const int1 = () => asn1.create(A, T.INTEGER, false, asn1.integerToDer(1).getBytes());
const octet = (b: Uint8Array) => asn1.create(A, T.OCTETSTRING, false, toBin(b));
const derOf = (n: forge.asn1.Asn1) => fromBin(asn1.toDer(n).getBytes());
const OIDS = {
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  sha256: '2.16.840.1.101.3.4.2.1',
  rsa: '1.2.840.113549.1.1.1',
};

function cmpBytes(a: Uint8Array, b: Uint8Array) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/** Builds the detached CMS SignedData for `data`. Returns its DER bytes. */
export async function buildCms(data: Uint8Array, id: Identity, date: Date): Promise<Uint8Array> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data.slice()));
  const time =
    date.getUTCFullYear() < 2050
      ? asn1.create(A, T.UTCTIME, false, asn1.dateToUtcTime(date))
      : asn1.create(A, T.GENERALIZEDTIME, false, asn1.dateToGeneralizedTime(date));
  // DER: the members of a SET OF are sorted by their encoding
  const attrs = [
    seq([oidN(OIDS.contentType), set([oidN(OIDS.data)])]),
    seq([oidN(OIDS.signingTime), set([time])]),
    seq([oidN(OIDS.messageDigest), set([octet(digest)])]),
  ]
    .map((a) => ({ a, der: derOf(a) }))
    .sort((x, y) => cmpBytes(x.der, y.der))
    .map((x) => x.a);
  const signedAttrs = derOf(set(attrs));
  const key = await crypto.subtle.importKey('pkcs8', id.pkcs8.slice(), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, signedAttrs.slice()));

  // issuer and serial exactly as encoded in the signer certificate
  const certs = id.chainDer.map((d) => asn1.fromDer(toBin(d)));
  const tbs = certs[0].value[0] as forge.asn1.Asn1;
  const tv = tbs.value as forge.asn1.Asn1[];
  const off = tv[0].tagClass === asn1.Class.CONTEXT_SPECIFIC ? 1 : 0;
  const serial = tv[off];
  const issuer = tv[off + 2];

  const signerInfo = seq([
    int1(),
    seq([issuer, serial]),
    seq([oidN(OIDS.sha256), nul()]),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, attrs),
    seq([oidN(OIDS.rsa), nul()]),
    asn1.create(A, T.OCTETSTRING, false, toBin(signature)),
  ]);
  const signedData = seq([
    int1(),
    set([seq([oidN(OIDS.sha256), nul()])]),
    seq([oidN(OIDS.data)]),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, certs),
    set([signerInfo]),
  ]);
  return derOf(seq([oidN(OIDS.signedData), asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [signedData])]));
}

/* ---------- the visible appearance ---------- */

/** "25 Nov 2026, 14:03 +04:00" */
export function formatWhen(d: Date) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const hh = String(Math.floor(Math.abs(off) / 60)).padStart(2, '0');
  const mm = String(Math.abs(off) % 60).padStart(2, '0');
  const date = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${date}, ${time} ${sign}${hh}:${mm}`;
}

export interface AppearanceText {
  lines: { text: string; size: number; strong: boolean }[];
}

/** The lines of a visible signature box. */
export function appearanceLines(name: string, date: Date, reason?: string, location?: string) {
  const lines = [
    { text: 'Digitally signed by', strong: false },
    { text: name, strong: true },
    { text: formatWhen(date), strong: false },
  ];
  if (reason?.trim()) lines.push({ text: `Reason: ${reason.trim()}`, strong: false });
  if (location?.trim()) lines.push({ text: `Location: ${location.trim()}`, strong: false });
  return lines;
}

const fmt = (n: number) => (Math.round(n * 1000) / 1000).toString();

function appearanceStream(font: PDFFont, unicode: boolean, w: number, h: number, lines: { text: string; strong: boolean }[]) {
  const clean = (s: string) => (unicode ? s : s.replace(/[^\x20-\x7e]/g, '?'));
  const pad = Math.min(6, Math.max(2, h * 0.08));
  const bar = Math.max(0.8, Math.min(2, h * 0.025));
  const x = pad + bar + Math.max(3, pad);
  const lead = 1.22;
  const strongScale = 1.3;
  const units = lines.reduce((s, l) => s + (l.strong ? strongScale : 1) * lead, 0);
  let size = (h - 2 * pad) / units;
  for (const l of lines) {
    const w1 = font.widthOfTextAtSize(clean(l.text), 1) * (l.strong ? strongScale : 1);
    if (w1 > 0) size = Math.min(size, (w - x - pad) / w1);
  }
  size = Math.max(2, Math.min(size, 11));
  const total = units * size;
  let y = h - (h - total) / 2;
  const ink = '0.098 0.114 0.110';
  const ink2 = '0.282 0.318 0.306';
  const ops: string[] = [];
  // a thin rule along the left edge, the same weight as our selection outlines
  ops.push(`q ${ink} rg ${fmt(pad)} ${fmt((h - total) / 2)} ${fmt(bar)} ${fmt(total)} re f Q`);
  ops.push('BT');
  for (const l of lines) {
    const s = size * (l.strong ? strongScale : 1);
    y -= s * lead;
    const baseline = y + s * (lead - 1) * 0.5 + s * 0.22;
    ops.push(`/F1 ${fmt(s)} Tf ${l.strong ? ink : ink2} rg 1 0 0 1 ${fmt(x)} ${fmt(baseline)} Tm ${font.encodeText(clean(l.text)).toString()} Tj`);
  }
  ops.push('ET');
  return ops.join('\n');
}

/* ---------- signing ---------- */

export class SignError extends Error {}

function hexOf(b: Uint8Array) {
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s.toUpperCase();
}

/** Signs `base` (the document as Save would write it). Returns the bytes of the signed file. */
export async function signPdf(base: Uint8Array, id: Identity, o: SignOptions = {}): Promise<Uint8Array> {
  const date = o.date ?? new Date();
  const existing = (await findSignatures(base)).filter((s) => s.signed);
  const incremental = existing.length > 0;
  const doc = await PDFDocument.load(base, { updateMetadata: false, forIncrementalUpdate: incremental, ignoreEncryption: true });
  if (doc.isEncrypted || doc.context.trailerInfo.Encrypt) {
    throw new SignError(
      'This document is password-protected. Kagiz cannot sign protected files yet: remove the protection, sign, and protect the signed copy afterwards with a tool that keeps signatures.',
    );
  }
  const ctx = doc.context;
  const pages = doc.getPages();
  const pageIndex = o.visible ? o.visible.page : 0;
  const page = pages[pageIndex];
  if (!page) throw new SignError('The page for the signature box no longer exists.');

  // unique field name
  const acro = doc.catalog.getOrCreateAcroForm();
  const names = new Set(acro.getAllFields().map(([f]) => f.getFullyQualifiedName()));
  let n = 1;
  while (names.has(`Signature${n}`)) n++;
  const fieldName = `Signature${n}`;

  const certLen = id.chainDer.reduce((s, d) => s + d.length, 0);
  const reserve = certLen + id.bits / 8 + 2048;

  const sigDict = ctx.obj({
    Type: 'Sig',
    Filter: 'Adobe.PPKLite',
    SubFilter: 'adbe.pkcs7.detached',
    ByteRange: [0, PH, PH, PH],
    Contents: PDFHexString.of('0'.repeat(reserve * 2)),
    M: PDFString.fromDate(date),
    Name: PDFHexString.fromText(id.name),
  }) as PDFDict;
  if (o.reason?.trim()) sigDict.set(PDFName.of('Reason'), PDFHexString.fromText(o.reason.trim()));
  if (o.location?.trim()) sigDict.set(PDFName.of('Location'), PDFHexString.fromText(o.location.trim()));
  sigDict.set(PDFName.of('Prop_Build'), ctx.obj({ App: { Name: 'Kagiz' } }));
  const sigRef = ctx.register(sigDict);

  let rect: [number, number, number, number] = [0, 0, 0, 0];
  const widget = ctx.obj({
    Type: 'Annot',
    Subtype: 'Widget',
    FT: 'Sig',
    F: 132, // print + locked
    P: page.ref,
    V: sigRef,
  }) as PDFDict;
  widget.set(PDFName.of('T'), PDFHexString.fromText(fieldName));
  if (o.visible) {
    const [x0, y0, x1, y1] = o.visible.rect;
    rect = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    const rot = (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
    const rw = rect[2] - rect[0];
    const rh = rect[3] - rect[1];
    // draw upright for the reader: on a rotated page the box is turned with the page
    const [w, h] = rot % 180 === 0 ? [rw, rh] : [rh, rw];
    const matrix = { 0: [1, 0, 0, 1, 0, 0], 90: [0, 1, -1, 0, 0, 0], 180: [-1, 0, 0, -1, 0, 0], 270: [0, -1, 1, 0, 0, 0] }[rot];
    await loadFont();
    const { font, unicode } = embedTextFont(doc);
    const text = appearanceStream(font, unicode, w, h, appearanceLines(id.name, date, o.reason, o.location));
    const ap = ctx.flateStream(text, {
      Type: 'XObject',
      Subtype: 'Form',
      BBox: [0, 0, w, h],
      Matrix: matrix,
      Resources: { Font: { F1: font.ref } },
    });
    widget.set(PDFName.of('AP'), ctx.obj({ N: ctx.register(ap) }));
  }
  widget.set(PDFName.of('Rect'), ctx.obj(rect));
  const widgetRef = ctx.register(widget);
  page.node.addAnnot(widgetRef);
  acro.addField(widgetRef);
  acro.dict.set(PDFName.of('SigFlags'), PDFNumber.of(3));
  // make sure the changed dictionaries are written in an incremental update
  if (incremental && ctx.snapshot) {
    ctx.snapshot.markRefForSave(page.ref);
    const acroRef = doc.catalog.get(PDFName.of('AcroForm'));
    if (acroRef && 'objectNumber' in acroRef) ctx.snapshot.markRefForSave(acroRef as never);
    else ctx.snapshot.markRefForSave(ctx.trailerInfo.Root as never);
    const annots = page.node.get(PDFName.of('Annots'));
    if (annots && 'objectNumber' in annots) ctx.snapshot.markRefForSave(annots as never);
    const fields = acro.dict.get(PDFName.of('Fields'));
    if (fields && 'objectNumber' in fields) ctx.snapshot.markRefForSave(fields as never);
  }

  const bytes = incremental
    ? await doc.commit({ useObjectStreams: false })
    : await doc.save({ useObjectStreams: false, updateFieldAppearances: false });

  return patch(bytes, id, date, reserve);
}

/** Fills in /ByteRange and /Contents of the one placeholder signature in `bytes`. */
async function patch(bytes: Uint8Array, id: Identity, date: Date, reserve: number): Promise<Uint8Array> {
  const s = new TextDecoder('latin1').decode(bytes);
  const found = [...s.matchAll(PH_RE)];
  if (found.length !== 1) throw new SignError(`internal: expected one signature placeholder, found ${found.length}`);
  const brAt = found[0].index!;
  const brLen = found[0][0].length;
  const cKey = s.indexOf('/Contents', brAt);
  const lt = s.indexOf('<', cKey);
  const gt = s.indexOf('>', lt);
  if (cKey < 0 || lt < 0 || gt < 0 || gt - lt - 1 !== reserve * 2 || !/^0+$/.test(s.slice(lt + 1, gt))) {
    throw new SignError('internal: the signature placeholder was not written as expected');
  }
  const a = lt;
  const b = gt + 1;
  const range = `/ByteRange [0 ${a} ${b} ${bytes.length - b}]`;
  if (range.length > brLen) throw new SignError('internal: byte range does not fit');
  const out = bytes.slice();
  const pad = range.slice(0, -1) + ' '.repeat(brLen - range.length) + ']';
  for (let i = 0; i < pad.length; i++) out[brAt + i] = pad.charCodeAt(i);

  const data = new Uint8Array(a + (out.length - b));
  data.set(out.subarray(0, a), 0);
  data.set(out.subarray(b), a);
  const cms = await buildCms(data, id, date);
  if (cms.length > reserve) throw new SignError('internal: the signature is larger than the space reserved for it');
  const hx = hexOf(cms);
  for (let i = 0; i < hx.length; i++) out[lt + 1 + i] = hx.charCodeAt(i);
  return out;
}

/** Field names of a document (for tests and checks). */
export function sigFieldCount(doc: PDFDocument) {
  const acro = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  return acro?.lookupMaybe(PDFName.of('Fields'), PDFArray)?.size() ?? 0;
}
