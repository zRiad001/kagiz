// Finds the signature fields of a PDF file and checks every signature locally:
//   1. the bytes covered by /ByteRange hash to the digest the signer signed,
//   2. the signature verifies with the signer's certificate (WebCrypto),
//   3. the certificate's validity dates,
//   4. who issued the certificate (reported, never trusted).
// The CMS structure is read with our own DER reader (der.ts); nothing here relies on
// node-forge, so the tests can check the same files independently with forge.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, type PDFObject } from '@cantoo/pdf-lib';
import { content, DerError, equal, hex, intHex, oid, parse, raw, text, time, type Node } from './der';

/* ---------- certificates ---------- */

export interface CertInfo {
  subject: Record<string, string>;
  issuer: Record<string, string>;
  /** display name: common name, else organisation, else e-mail */
  name: string;
  issuerName: string;
  serial: string;
  notBefore: Date;
  notAfter: Date;
  selfSigned: boolean;
  /** 'RSA 2048', 'ECDSA P-256' ... */
  keyLabel: string;
  /** SHA-256 of the DER certificate, hex */
  fingerprint: string;
  der: Uint8Array;
  spki: Uint8Array;
  keyAlg: string;
  /** EC curve oid, when keyAlg is EC */
  curve?: string;
  issuerDer: Uint8Array;
  subjectDer: Uint8Array;
}

const NAME_KEYS: Record<string, string> = {
  '2.5.4.3': 'CN',
  '2.5.4.10': 'O',
  '2.5.4.11': 'OU',
  '2.5.4.6': 'C',
  '2.5.4.7': 'L',
  '2.5.4.8': 'ST',
  '1.2.840.113549.1.9.1': 'E',
};

function readName(buf: Uint8Array, n: Node): Record<string, string> {
  const out: Record<string, string> = {};
  for (const set of n.children) {
    for (const atv of set.children) {
      if (atv.children.length < 2) continue;
      const key = NAME_KEYS[oid(buf, atv.children[0])];
      if (key && !(key in out)) out[key] = text(buf, atv.children[1]);
    }
  }
  return out;
}

const displayName = (n: Record<string, string>) => n.CN || n.O || n.E || n.OU || 'Unknown signer';

const RSA = '1.2.840.113549.1.1.1';
const EC = '1.2.840.10045.2.1';
const CURVES: Record<string, { name: string; size: number }> = {
  '1.2.840.10045.3.1.7': { name: 'P-256', size: 32 },
  '1.3.132.0.34': { name: 'P-384', size: 48 },
  '1.3.132.0.35': { name: 'P-521', size: 66 },
};

export async function readCertificate(der: Uint8Array): Promise<CertInfo> {
  const root = parse(der);
  const tbs = root.children[0];
  if (!tbs?.children?.length) throw new DerError('not a certificate');
  let i = tbs.children[0].tag === 0xa0 ? 1 : 0;
  const serialN = tbs.children[i++];
  i++; // signature algorithm
  const issuerN = tbs.children[i++];
  const validity = tbs.children[i++];
  const subjectN = tbs.children[i++];
  const spkiN = tbs.children[i++];
  const subject = readName(der, subjectN);
  const issuer = readName(der, issuerN);
  const algN = spkiN.children[0];
  const keyAlg = oid(der, algN.children[0]);
  let keyLabel = 'unknown key type';
  let curve: string | undefined;
  if (keyAlg === RSA) {
    // BIT STRING -> RSAPublicKey SEQUENCE { modulus, exponent }
    const bits = spkiN.children[1];
    const inner = parse(der, bits.body + 1, bits.end);
    let mod = content(der, inner.children[0]);
    while (mod.length && mod[0] === 0) mod = mod.subarray(1);
    keyLabel = `RSA ${mod.length * 8}`;
  } else if (keyAlg === EC) {
    curve = algN.children[1] && algN.children[1].tag === 0x06 ? oid(der, algN.children[1]) : undefined;
    keyLabel = `ECDSA ${(curve && CURVES[curve]?.name) || 'curve'}`;
  }
  const issuerDer = raw(der, issuerN).slice();
  const subjectDer = raw(der, subjectN).slice();
  const fp = new Uint8Array(await crypto.subtle.digest('SHA-256', der.slice()));
  return {
    subject,
    issuer,
    name: displayName(subject),
    issuerName: displayName(issuer),
    serial: intHex(der, serialN),
    notBefore: time(der, validity.children[0]),
    notAfter: time(der, validity.children[1]),
    selfSigned: equal(issuerDer, subjectDer),
    keyLabel,
    fingerprint: hex(fp),
    der: der.slice(),
    spki: raw(der, spkiN).slice(),
    keyAlg,
    curve,
    issuerDer,
    subjectDer,
  };
}

/* ---------- CMS ---------- */

const DIGESTS: Record<string, string> = {
  '1.3.14.3.2.26': 'SHA-1',
  '2.16.840.1.101.3.4.2.1': 'SHA-256',
  '2.16.840.1.101.3.4.2.2': 'SHA-384',
  '2.16.840.1.101.3.4.2.3': 'SHA-512',
};
/** signature algorithm oid -> hash it implies */
const SIG_HASH: Record<string, string> = {
  '1.2.840.113549.1.1.5': 'SHA-1',
  '1.2.840.113549.1.1.11': 'SHA-256',
  '1.2.840.113549.1.1.12': 'SHA-384',
  '1.2.840.113549.1.1.13': 'SHA-512',
  '1.2.840.10045.4.1': 'SHA-1',
  '1.2.840.10045.4.3.2': 'SHA-256',
  '1.2.840.10045.4.3.3': 'SHA-384',
  '1.2.840.10045.4.3.4': 'SHA-512',
};
const RSA_SIGS = new Set([RSA, '1.2.840.113549.1.1.5', '1.2.840.113549.1.1.11', '1.2.840.113549.1.1.12', '1.2.840.113549.1.1.13']);
const EC_SIGS = new Set(['1.2.840.10045.4.1', '1.2.840.10045.4.3.2', '1.2.840.10045.4.3.3', '1.2.840.10045.4.3.4']);
const PSS = '1.2.840.113549.1.1.10';

const A_CONTENT_TYPE = '1.2.840.113549.1.9.3';
const A_DIGEST = '1.2.840.113549.1.9.4';
const A_TIME = '1.2.840.113549.1.9.5';
const A_TIMESTAMP = '1.2.840.113549.1.9.16.2.14';

export interface CmsInfo {
  digestName: string | null;
  digestOid: string;
  /** messageDigest attribute; null when the signature has no signed attributes */
  signedDigest: Uint8Array | null;
  /** exact bytes the signature covers (signed attributes re-tagged as SET), null = the content itself */
  signedAttrs: Uint8Array | null;
  signature: Uint8Array;
  sigAlg: string;
  signingTime: Date | null;
  hasTimestamp: boolean;
  signer: CertInfo | null;
  certs: CertInfo[];
}

export async function readCms(der: Uint8Array): Promise<CmsInfo> {
  const ci = parse(der);
  if (ci.children.length < 2 || oid(der, ci.children[0]) !== '1.2.840.113549.1.7.2') throw new DerError('not a CMS signed-data structure');
  const sd = ci.children[1].children[0];
  const kids = sd.children;
  let k = 3;
  const certs: CertInfo[] = [];
  if (kids[k]?.tag === 0xa0) {
    for (const c of kids[k].children) {
      if (c.tag !== 0x30) continue; // other certificate formats
      try {
        certs.push(await readCertificate(raw(der, c).slice()));
      } catch (e) {
        console.warn('unreadable certificate in signature', e);
      }
    }
    k++;
  }
  if (kids[k]?.tag === 0xa1) k++;
  const infos = kids[k];
  if (!infos || infos.tag !== 0x31 || !infos.children.length) throw new DerError('the signature has no signer');
  const si = infos.children[0].children;
  const sid = si[1];
  let j = 2;
  const digestOid = oid(der, si[j++].children[0]);
  let signedAttrs: Uint8Array | null = null;
  let signedDigest: Uint8Array | null = null;
  let signingTime: Date | null = null;
  if (si[j].tag === 0xa0) {
    const node = si[j++];
    signedAttrs = raw(der, node).slice();
    signedAttrs[0] = 0x31; // [0] IMPLICIT -> SET OF, as it was signed
    for (const attr of node.children) {
      const type = oid(der, attr.children[0]);
      const val = attr.children[1]?.children[0];
      if (!val) continue;
      if (type === A_DIGEST) signedDigest = content(der, val).slice();
      else if (type === A_TIME) signingTime = time(der, val);
      else if (type === A_CONTENT_TYPE) {
        /* data; nothing to check */
      }
    }
  }
  const sigAlg = oid(der, si[j++].children[0]);
  const signature = content(der, si[j++]).slice();
  let hasTimestamp = false;
  if (si[j]?.tag === 0xa1) hasTimestamp = si[j].children.some((a) => oid(der, a.children[0]) === A_TIMESTAMP);

  // who signed: IssuerAndSerialNumber or [0] SubjectKeyIdentifier
  let signer: CertInfo | null = null;
  if (sid.tag === 0x30) {
    const issuer = raw(der, sid.children[0]);
    const serial = intHex(der, sid.children[1]);
    signer = certs.find((c) => c.serial === serial && equal(c.issuerDer, issuer)) ?? null;
  } else if (sid.tag === 0x80) {
    const ski = hex(content(der, sid));
    for (const c of certs) {
      // compare with the SHA-1 of the public key bits, the usual key identifier
      const s = parse(c.spki);
      const bits = s.children[1];
      const h = hex(new Uint8Array(await crypto.subtle.digest('SHA-1', c.spki.slice(bits.body + 1, bits.end))));
      if (h === ski) signer = c;
    }
    if (!signer && certs.length === 1) signer = certs[0];
  }
  return {
    digestName: DIGESTS[digestOid] ?? null,
    digestOid,
    signedDigest,
    signedAttrs,
    signature,
    sigAlg,
    signingTime,
    hasTimestamp,
    signer,
    certs,
  };
}

/** ECDSA-Sig-Value (DER) -> r || s, the form WebCrypto expects. */
function ecdsaRaw(sig: Uint8Array, size: number): Uint8Array {
  const n = parse(sig);
  const out = new Uint8Array(size * 2);
  n.children.slice(0, 2).forEach((part, i) => {
    let b = content(sig, part);
    while (b.length > size && b[0] === 0) b = b.subarray(1);
    if (b.length > size) throw new DerError('ECDSA value too long');
    out.set(b, i * size + (size - b.length));
  });
  return out;
}

export type SigCheck = { ok: true } | { ok: false; reason: 'mismatch' } | { ok: false; reason: 'unsupported'; what: string };

/** Verifies the CMS signature value with the signer's public key. */
export async function checkSignature(cms: CmsInfo, data: Uint8Array): Promise<SigCheck> {
  const cert = cms.signer;
  if (!cert) return { ok: false, reason: 'unsupported', what: 'the signer certificate is not in the file' };
  const hash = SIG_HASH[cms.sigAlg] ?? cms.digestName;
  if (!hash) return { ok: false, reason: 'unsupported', what: 'an unknown hash algorithm' };
  const signed = cms.signedAttrs ?? data;
  if (cert.keyAlg === RSA && RSA_SIGS.has(cms.sigAlg)) {
    const key = await crypto.subtle.importKey('spki', cert.spki.slice(), { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, cms.signature.slice(), signed.slice());
    return ok ? { ok: true } : { ok: false, reason: 'mismatch' };
  }
  if (cert.keyAlg === EC && EC_SIGS.has(cms.sigAlg)) {
    const curve = cert.curve && CURVES[cert.curve];
    if (!curve) return { ok: false, reason: 'unsupported', what: 'this elliptic curve' };
    const key = await crypto.subtle.importKey('spki', cert.spki.slice(), { name: 'ECDSA', namedCurve: curve.name }, false, ['verify']);
    let rs: Uint8Array;
    try {
      rs = ecdsaRaw(cms.signature, curve.size);
    } catch {
      return { ok: false, reason: 'mismatch' };
    }
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash }, key, rs.slice(), signed.slice());
    return ok ? { ok: true } : { ok: false, reason: 'mismatch' };
  }
  if (cms.sigAlg === PSS) return { ok: false, reason: 'unsupported', what: 'RSA-PSS signatures' };
  return { ok: false, reason: 'unsupported', what: 'this kind of signature' };
}

/* ---------- signatures in a PDF ---------- */

export type Coverage = 'whole' | 'added' | 'broken';

export interface Verdict {
  /** the byte range is well formed */
  coverage: Coverage;
  /** bytes after the signed part (when coverage is 'added') */
  extra: number;
  /** digest of the signed bytes equals the digest inside the signature; null = could not check */
  digestOk: boolean | null;
  sig: SigCheck | null;
  /** certificate valid at the (claimed) signing time; null = unknown */
  certValidAtSigning: boolean | null;
  certExpiredNow: boolean;
  /** why nothing could be checked, if so */
  problem: string | null;
}

export interface SigEntry {
  /** fully qualified field name */
  field: string;
  /** page index in the source file, -1 when the widget is on no page */
  page: number;
  /** widget rectangle in PDF user space; null for an invisible signature */
  rect: [number, number, number, number] | null;
  signed: boolean;
  /** the remaining fields only when signed */
  name?: string;
  reason?: string;
  location?: string;
  contact?: string;
  /** /M of the signature dictionary */
  dictTime?: Date | null;
  subFilter?: string;
  byteRange?: number[];
  cms?: CmsInfo | null;
  verdict?: Verdict;
}

const str = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : undefined);

/** "D:20261125140312+04'00'" -> Date */
export function parsePdfDate(s: string | undefined): Date | null {
  if (!s) return null;
  const m = s.match(/^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(Z|[+-])?(\d{2})?'?(\d{2})?'?/);
  if (!m) return null;
  const ms = Date.UTC(+m[1], +(m[2] ?? 1) - 1, +(m[3] ?? 1), +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  if (m[7] === '+' || m[7] === '-') {
    const off = (+(m[8] ?? 0) * 60 + +(m[9] ?? 0)) * 60_000;
    return new Date(m[7] === '+' ? ms - off : ms + off);
  }
  return new Date(ms);
}

const isWs = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09 || c === 0x0c || c === 0x00;
const hexVal = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);

/** The signature bytes stored between the two signed ranges ("<...>"), or null when the gap is not one hex string. */
function gapBytes(bytes: Uint8Array, from: number, to: number): Uint8Array | null {
  if (bytes[from] !== 0x3c || bytes[to - 1] !== 0x3e) return null;
  const out: number[] = [];
  let hi = -1;
  for (let i = from + 1; i < to - 1; i++) {
    const c = bytes[i];
    if (isWs(c) && c !== 0) continue;
    const v = hexVal(c);
    if (v < 0) return null;
    if (hi < 0) hi = v;
    else {
      out.push(hi * 16 + v);
      hi = -1;
    }
  }
  if (hi >= 0) out.push(hi * 16);
  return new Uint8Array(out);
}

/** Checks one signature dictionary's byte range and CMS against the file bytes. */
export async function verifyRange(
  bytes: Uint8Array,
  br: number[],
  subFilter: string | undefined,
): Promise<{ verdict: Verdict; cms: CmsInfo | null }> {
  const v: Verdict = { coverage: 'broken', extra: 0, digestOk: null, sig: null, certValidAtSigning: null, certExpiredNow: false, problem: null };
  if (br.length !== 4 || br.some((n) => !Number.isInteger(n) || n < 0)) {
    v.problem = 'The signature does not say which part of the file it covers.';
    return { verdict: v, cms: null };
  }
  const [a, b, c, d] = br;
  if (a !== 0 || a + b > c || c + d > bytes.length) {
    v.problem = 'The part of the file this signature covers does not fit the file.';
    return { verdict: v, cms: null };
  }
  const der = gapBytes(bytes, b, c);
  if (!der) {
    v.problem = 'The signed part of the file leaves out more than the signature itself.';
    return { verdict: v, cms: null };
  }
  const tail = bytes.subarray(c + d);
  v.extra = tail.length;
  v.coverage = tail.every(isWs) ? 'whole' : 'added';
  if (subFilter && !/^(adbe\.pkcs7\.detached|ETSI\.CAdES\.detached)$/.test(subFilter)) {
    v.problem = `Kagiz cannot check signatures of the format ${subFilter}.`;
    return { verdict: v, cms: null };
  }
  let cms: CmsInfo;
  try {
    cms = await readCms(der);
  } catch (e) {
    v.problem = `The signature data could not be read (${(e as Error).message}).`;
    return { verdict: v, cms: null };
  }
  const data = new Uint8Array(b + d);
  data.set(bytes.subarray(0, b), 0);
  data.set(bytes.subarray(c, c + d), b);
  if (cms.signedDigest) {
    if (!cms.digestName) v.problem = 'The signature uses a hash algorithm Kagiz does not support.';
    else {
      const got = new Uint8Array(await crypto.subtle.digest(cms.digestName, data));
      v.digestOk = equal(got, cms.signedDigest);
    }
  }
  try {
    v.sig = await checkSignature(cms, data);
  } catch (e) {
    v.sig = { ok: false, reason: 'unsupported', what: `the signer's key (${(e as Error).message})` };
  }
  // without signed attributes the signature is over the data itself, so it also proves the digest
  if (!cms.signedDigest && v.sig.ok) v.digestOk = true;
  else if (!cms.signedDigest && v.sig && !v.sig.ok && v.sig.reason === 'mismatch') v.digestOk = false;
  const cert = cms.signer;
  if (cert) {
    const when = cms.signingTime;
    v.certValidAtSigning = when ? when >= cert.notBefore && when <= cert.notAfter : null;
    v.certExpiredNow = Date.now() > cert.notAfter.getTime();
  }
  return { verdict: v, cms };
}

const num = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : NaN);

function rectOf(o: PDFObject | undefined): [number, number, number, number] | null {
  if (!(o instanceof PDFArray) || o.size() !== 4) return null;
  const r = o.asArray().map((x) => num(x));
  if (r.some((x) => !Number.isFinite(x))) return null;
  const q: [number, number, number, number] = [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
  return q[2] - q[0] < 0.5 || q[3] - q[1] < 0.5 ? null : q;
}

/** Every signature field of a PDF file, signed or empty, with its verdict. */
export async function findSignatures(bytes: Uint8Array): Promise<SigEntry[]> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  const ctx = doc.context;
  const acro = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  const fields = acro?.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (!fields) return [];

  // widget -> page index
  const pageOf = new Map<string, number>();
  doc.getPages().forEach((p, i) => {
    const annots = p.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
    annots?.asArray().forEach((r) => r instanceof PDFRef && pageOf.set(r.toString(), i));
  });
  const pageRefIndex = new Map(doc.getPages().map((p, i) => [p.ref.toString(), i]));

  const out: SigEntry[] = [];
  const seen = new Set<string>();
  const walk = async (ref: PDFObject, parentName: string, ft: string | undefined) => {
    const key = ref instanceof PDFRef ? ref.toString() : '';
    if (key) {
      if (seen.has(key)) return;
      seen.add(key);
    }
    const dict = ref instanceof PDFRef ? ctx.lookup(ref) : ref;
    if (!(dict instanceof PDFDict)) return;
    const t = str(dict.lookup(PDFName.of('T')));
    const name = t === undefined ? parentName : parentName ? `${parentName}.${t}` : t;
    const myFt = dict.lookupMaybe(PDFName.of('FT'), PDFName)?.asString().slice(1) ?? ft;
    const kids = dict.lookupMaybe(PDFName.of('Kids'), PDFArray);
    const fieldKids = kids?.asArray().filter((k) => {
      const kd = k instanceof PDFRef ? ctx.lookup(k) : k;
      return kd instanceof PDFDict && kd.has(PDFName.of('T'));
    });
    if (kids && fieldKids && fieldKids.length) {
      for (const k of fieldKids) await walk(k, name, myFt);
      return;
    }
    if (myFt !== 'Sig') return;
    // widgets: the field itself (merged) or its kids
    const widgets = kids ? kids.asArray() : [ref];
    let page = -1;
    let rect: SigEntry['rect'] = null;
    for (const w of widgets) {
      const wd = w instanceof PDFRef ? ctx.lookup(w) : w;
      if (!(wd instanceof PDFDict)) continue;
      const r = rectOf(wd.lookup(PDFName.of('Rect')));
      let pg = w instanceof PDFRef ? (pageOf.get(w.toString()) ?? -1) : -1;
      if (pg < 0) {
        const p = wd.get(PDFName.of('P'));
        if (p instanceof PDFRef) pg = pageRefIndex.get(p.toString()) ?? -1;
      }
      if (page < 0 || (r && !rect)) {
        page = pg;
        rect = r;
      }
    }
    const entry: SigEntry = { field: name || 'Signature', page, rect, signed: false };
    const v = dict.lookup(PDFName.of('V'));
    if (v instanceof PDFDict) {
      entry.signed = true;
      entry.name = str(v.lookup(PDFName.of('Name')));
      entry.reason = str(v.lookup(PDFName.of('Reason')));
      entry.location = str(v.lookup(PDFName.of('Location')));
      entry.contact = str(v.lookup(PDFName.of('ContactInfo')));
      entry.dictTime = parsePdfDate(str(v.lookup(PDFName.of('M'))));
      entry.subFilter = v.lookupMaybe(PDFName.of('SubFilter'), PDFName)?.asString().slice(1);
      const brObj = v.lookup(PDFName.of('ByteRange'));
      const br = brObj instanceof PDFArray ? brObj.asArray().map((x) => num(x)) : [];
      entry.byteRange = br;
      const res = await verifyRange(bytes, br, entry.subFilter);
      entry.verdict = res.verdict;
      entry.cms = res.cms;
    }
    out.push(entry);
  };
  for (const f of fields.asArray()) await walk(f, '', undefined);
  return out;
}

export { mayHaveSignatures } from './sniff';
