// A small DER/BER reader that keeps byte offsets. The signature check needs the exact
// bytes of some elements (the signed attributes, the certificate's public key), so it
// reads the structure itself instead of decoding and re-encoding.

export interface Node {
  /** first identifier byte (class + constructed bit + tag number for low tags) */
  tag: number;
  /** offset of the identifier byte */
  start: number;
  /** offset of the first content byte */
  body: number;
  /** offset just after the element (after the end-of-contents octets for BER indefinite) */
  end: number;
  /** content length (end of contents - body) */
  len: number;
  constructed: boolean;
  children: Node[];
}

export class DerError extends Error {}

/** Parses one element at `pos`. Constructed elements are parsed recursively. */
export function parse(buf: Uint8Array, pos = 0, limit = buf.length, depth = 0): Node {
  if (depth > 40) throw new DerError('structure too deep');
  if (pos >= limit) throw new DerError('unexpected end of data');
  const start = pos;
  const tag = buf[pos++];
  if ((tag & 0x1f) === 0x1f) {
    // high tag number form: skip the tag bytes
    while (pos < limit && buf[pos] & 0x80) pos++;
    pos++;
  }
  if (pos >= limit) throw new DerError('unexpected end of data');
  let len = buf[pos++];
  let indefinite = false;
  if (len === 0x80) {
    indefinite = true;
    len = -1;
  } else if (len & 0x80) {
    const n = len & 0x7f;
    if (n > 4) throw new DerError('length too large');
    len = 0;
    for (let i = 0; i < n; i++) {
      if (pos >= limit) throw new DerError('unexpected end of data');
      len = len * 256 + buf[pos++];
    }
  }
  const body = pos;
  const constructed = (tag & 0x20) !== 0;
  const children: Node[] = [];
  if (indefinite) {
    if (!constructed) throw new DerError('indefinite length on a primitive element');
    let p = body;
    while (true) {
      if (p + 1 >= limit) throw new DerError('missing end of contents');
      if (buf[p] === 0 && buf[p + 1] === 0) break;
      const c = parse(buf, p, limit, depth + 1);
      children.push(c);
      p = c.end;
    }
    return { tag, start, body, end: p + 2, len: p - body, constructed, children };
  }
  const end = body + len;
  if (end > limit) throw new DerError('element runs past the end of data');
  if (constructed) {
    let p = body;
    while (p < end) {
      const c = parse(buf, p, end, depth + 1);
      children.push(c);
      p = c.end;
    }
  }
  return { tag, start, body, end, len, constructed, children };
}

export const raw = (buf: Uint8Array, n: Node) => buf.subarray(n.start, n.end);
export const content = (buf: Uint8Array, n: Node) => buf.subarray(n.body, n.body + n.len);

export function oid(buf: Uint8Array, n: Node): string {
  if (n.tag !== 0x06) throw new DerError('expected an object identifier');
  const b = content(buf, n);
  const out: number[] = [];
  let v = 0;
  for (let i = 0; i < b.length; i++) {
    v = v * 128 + (b[i] & 0x7f);
    if (!(b[i] & 0x80)) {
      if (!out.length) {
        const first = v < 80 ? Math.floor(v / 40) : 2;
        out.push(first, v - first * 40);
      } else out.push(v);
      v = 0;
    }
  }
  return out.join('.');
}

/** Text of a string element (UTF8String, PrintableString, IA5String, T61String, BMPString, UniversalString). */
export function text(buf: Uint8Array, n: Node): string {
  const b = content(buf, n);
  switch (n.tag) {
    case 0x1e: {
      let s = '';
      for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
      return s;
    }
    case 0x1c: {
      let s = '';
      for (let i = 0; i + 3 < b.length; i += 4) s += String.fromCodePoint(((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0);
      return s;
    }
    case 0x14:
    case 0x13:
    case 0x16:
      return Array.from(b, (c) => String.fromCharCode(c)).join('');
    default:
      return new TextDecoder().decode(b);
  }
}

/** UTCTime or GeneralizedTime. */
export function time(buf: Uint8Array, n: Node): Date {
  const s = Array.from(content(buf, n), (c) => String.fromCharCode(c)).join('');
  const m =
    n.tag === 0x17
      ? s.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(Z|[+-]\d{4})$/)
      : s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})?(\d{2})?(?:\.\d+)?(Z|[+-]\d{4})?$/);
  if (!m) throw new DerError(`unreadable time ${s}`);
  let year = parseInt(m[1], 10);
  if (n.tag === 0x17) year += year < 50 ? 2000 : 1900;
  const ms = Date.UTC(year, parseInt(m[2], 10) - 1, parseInt(m[3], 10), parseInt(m[4], 10), parseInt(m[5] ?? '0', 10), parseInt(m[6] ?? '0', 10));
  const zone = m[7];
  if (zone && zone !== 'Z') {
    const off = (parseInt(zone.slice(1, 3), 10) * 60 + parseInt(zone.slice(3, 5), 10)) * 60_000;
    return new Date(zone[0] === '+' ? ms - off : ms + off);
  }
  return new Date(ms);
}

export const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function equal(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** INTEGER content without leading zero padding, as hex. */
export function intHex(buf: Uint8Array, n: Node): string {
  let b = content(buf, n);
  while (b.length > 1 && b[0] === 0) b = b.subarray(1);
  return hex(b);
}
