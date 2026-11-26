// Digital IDs: a private key plus its certificate, stored in a password-protected
// PKCS#12 file (.p12 / .pfx). Keys are generated with WebCrypto (off the main thread,
// so the window stays responsive) and wrapped into a certificate and PKCS#12 with forge.
import forge from 'node-forge';

export interface NewIdOptions {
  name: string;
  organisation?: string;
  email?: string;
  /** two-letter country code */
  country?: string;
  years: number;
  password: string;
  /** default 2048 */
  bits?: number;
}

/** An unlocked digital ID, ready to sign with. */
export interface Identity {
  /** PKCS#8 DER of the private key (RSA) */
  pkcs8: Uint8Array;
  /** modulus length in bits */
  bits: number;
  /** signer certificate first, then the rest of the chain */
  chain: forge.pki.Certificate[];
  chainDer: Uint8Array[];
  name: string;
  notBefore: Date;
  notAfter: Date;
  selfSigned: boolean;
  issuerName: string;
}

export class WrongPassword extends Error {}
export class UnsupportedId extends Error {}

const toBin = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(b.subarray(i, i + 0x8000)));
  return s;
};
const fromBin = (s: string) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
  return b;
};

const certName = (c: forge.pki.Certificate, which: 'subject' | 'issuer') => {
  const attrs = c[which];
  const get = (sn: string) => {
    const f = attrs.getField(sn) as { value?: string; valueTagClass?: number } | null;
    if (!f?.value) return undefined;
    // forge leaves UTF8String values as raw UTF-8 bytes
    if (f.valueTagClass === forge.asn1.Type.UTF8) {
      try {
        return forge.util.decodeUtf8(f.value);
      } catch {
        return f.value;
      }
    }
    return f.value;
  };
  return get('CN') ?? get('O') ?? get('E') ?? 'Unknown';
};

const getTbs = (c: forge.pki.Certificate) =>
  (forge.pki as unknown as { getTBSCertificate: (c: forge.pki.Certificate) => forge.asn1.Asn1 }).getTBSCertificate(c);

/** Random positive 16-byte serial number, hex. */
function serialHex() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[0] &= 0x7f;
  if (b[0] === 0) b[0] = 1;
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Generates an RSA key and a self-signed certificate; returns the .p12 file bytes. */
export async function createId(o: NewIdOptions, progress: (text: string) => void = () => {}): Promise<Uint8Array> {
  progress('Making a new key');
  const bits = o.bits ?? 2048;
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: bits, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const key = forge.pki.privateKeyFromAsn1(forge.asn1.fromDer(toBin(pkcs8))) as forge.pki.rsa.PrivateKey;
  const pub = forge.pki.setRsaPublicKey(key.n, key.e);

  progress('Writing the certificate');
  await new Promise((r) => setTimeout(r, 0));
  const cert = forge.pki.createCertificate();
  cert.publicKey = pub;
  cert.serialNumber = serialHex();
  const now = new Date();
  // a minute of slack for clocks that are slightly behind
  cert.validity.notBefore = new Date(now.getTime() - 60_000);
  const until = new Date(now);
  until.setFullYear(until.getFullYear() + o.years);
  cert.validity.notAfter = until;
  const attrs: forge.pki.CertificateField[] = [{ shortName: 'CN', value: o.name.trim(), valueTagClass: forge.asn1.Type.UTF8 as never }];
  if (o.organisation?.trim()) attrs.push({ shortName: 'O', value: o.organisation.trim(), valueTagClass: forge.asn1.Type.UTF8 as never });
  if (o.country?.trim()) attrs.push({ shortName: 'C', value: o.country.trim().toUpperCase() });
  if (o.email?.trim()) attrs.push({ name: 'emailAddress', value: o.email.trim() });
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  const ext: Record<string, unknown>[] = [
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
    { name: 'subjectKeyIdentifier' },
  ];
  if (o.email?.trim()) ext.push({ name: 'subjectAltName', altNames: [{ type: 1, value: o.email.trim() }] });
  cert.setExtensions(ext);
  // sign the certificate with WebCrypto (fast, off the main thread) instead of forge's RSA
  cert.siginfo.algorithmOid = forge.pki.oids.sha256WithRSAEncryption;
  cert.signatureOid = forge.pki.oids.sha256WithRSAEncryption;
  const tbsAsn1 = getTbs(cert);
  const tbs = forge.asn1.toDer(tbsAsn1).getBytes();
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, fromBin(tbs)));
  cert.signature = toBin(sig);
  // certificateToAsn1 writes this exact structure, so the file holds what was signed
  (cert as unknown as { tbsCertificate: unknown }).tbsCertificate = tbsAsn1;

  progress('Protecting the file with your password');
  await new Promise((r) => setTimeout(r, 0));
  const p12 = forge.pkcs12.toPkcs12Asn1(key, [cert], o.password, {
    algorithm: '3des',
    // forge writes this BMPString as UTF-16 itself
    friendlyName: o.name.trim(),
    generateLocalKeyId: true,
  });
  return fromBin(forge.asn1.toDer(p12).getBytes());
}

const EC_OID = '1.2.840.10045.2.1';
const ED_OIDS = new Set(['1.3.101.112', '1.3.101.113']);

/** Opens a .p12/.pfx file. Throws WrongPassword or UnsupportedId with a message for people. */
export async function openId(bytes: Uint8Array, password: string): Promise<Identity> {
  let asn: forge.asn1.Asn1;
  try {
    asn = forge.asn1.fromDer(toBin(bytes));
  } catch {
    throw new UnsupportedId('This file is not a digital ID. Choose a .p12 or .pfx file.');
  }
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(asn, false, password);
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (/password|MAC|decrypt|Invalid/i.test(msg)) throw new WrongPassword('That password does not open this digital ID. Check it and try again.');
    if (/Unsupported|not supported|unknown/i.test(msg))
      throw new UnsupportedId(`Kagiz cannot read this digital ID: it is protected in a way Kagiz does not support (${msg}).`);
    // without a checksum (MAC) a wrong password shows up as unreadable decrypted data
    throw new WrongPassword('That password does not open this digital ID, or the file is damaged. Check the password and try again.');
  }
  const keyBags = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
  ];
  if (!keyBags.length)
    throw new UnsupportedId(
      'This file holds certificates only, without a private key, so it cannot sign. Use the .p12 or .pfx file that contains your key.',
    );
  const bag = keyBags[0];
  if (!bag.key) {
    // forge could not read the key: find out which kind it is for a clear message
    let kind = 'an unsupported kind of key';
    try {
      const info = bag.asn1 as unknown as { value: { value: { value: string }[] }[] };
      const alg = forge.asn1.derToOid(info.value[1].value[0].value);
      if (alg === EC_OID) kind = 'an elliptic-curve (ECDSA) key';
      else if (ED_OIDS.has(alg)) kind = 'an Ed25519/Ed448 key';
    } catch {
      /* keep the general wording */
    }
    throw new UnsupportedId(`This digital ID uses ${kind}. Kagiz can sign with RSA keys only for now; ask for an RSA digital ID or create one here.`);
  }
  const key = bag.key as forge.pki.rsa.PrivateKey;
  const bits = key.n.bitLength();
  if (bits < 2048)
    throw new UnsupportedId(`This digital ID has a ${bits}-bit key, which is too weak to sign with today. Use a key of 2048 bits or more.`);

  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
  const certs = certBags.map((b) => b.cert).filter((c): c is forge.pki.Certificate => !!c);
  if (!certs.length) {
    // forge leaves cert empty for certificates with non-RSA keys
    throw new UnsupportedId('Kagiz could not read the certificate in this digital ID.');
  }
  // the signer certificate is the one whose public key matches the private key
  const mine = certs.find((c) => {
    const pk = c.publicKey as forge.pki.rsa.PublicKey | undefined;
    return pk?.n && pk.n.equals(key.n);
  });
  if (!mine) throw new UnsupportedId('The key and the certificate in this digital ID do not belong together.');
  // order the chain: signer, then issuer, then its issuer ...
  const chain = [mine];
  const rest = certs.filter((c) => c !== mine);
  for (let cur = mine; rest.length;) {
    const i = rest.findIndex((c) => c.subject.hash === cur.issuer.hash);
    if (i < 0 || cur.subject.hash === cur.issuer.hash) break;
    cur = rest.splice(i, 1)[0];
    chain.push(cur);
  }
  chain.push(...rest);
  const rsaPkcs8 = forge.asn1.toDer(forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(key))).getBytes();
  return {
    pkcs8: fromBin(rsaPkcs8),
    bits,
    chain,
    chainDer: chain.map((c) => fromBin(forge.asn1.toDer(forge.pki.certificateToAsn1(c)).getBytes())),
    name: certName(mine, 'subject'),
    notBefore: mine.validity.notBefore,
    notAfter: mine.validity.notAfter,
    selfSigned: mine.subject.hash === mine.issuer.hash,
    issuerName: certName(mine, 'issuer'),
  };
}

export { toBin, fromBin };
