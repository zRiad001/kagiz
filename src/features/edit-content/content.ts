// A small PDF content-stream reader: it splits decoded stream bytes into operators
// with their operands and remembers where each one starts and ends, so that single
// operators can be cut out or replaced while every other byte stays as it was.

export class Name {
  constructor(public readonly n: string) {}
}

export class Str {
  constructor(
    public readonly bytes: Uint8Array,
    public readonly hex: boolean,
  ) {}
}

export type Val = number | boolean | null | Name | Str | Val[] | Map<string, Val>;

export interface Op {
  op: string;
  args: Val[];
  /** byte offset of the first operand (or of the operator when it has none) */
  start: number;
  /** byte offset just after the operator (after EI for inline images) */
  end: number;
}

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

const isWs = (c: number) => WS.has(c);
const isRegular = (c: number) => !WS.has(c) && !DELIM.has(c);

type Tok =
  | { t: 'val'; v: Val; s: number; e: number }
  | { t: 'kw'; v: string; s: number; e: number }
  | { t: '['; s: number; e: number }
  | { t: ']'; s: number; e: number }
  | { t: '<<'; s: number; e: number }
  | { t: '>>'; s: number; e: number };

class Lexer {
  pos = 0;
  constructor(readonly b: Uint8Array) {}

  skipWs() {
    const b = this.b;
    while (this.pos < b.length) {
      const c = b[this.pos];
      if (isWs(c)) this.pos++;
      else if (c === 0x25) {
        while (this.pos < b.length && b[this.pos] !== 10 && b[this.pos] !== 13) this.pos++;
      } else break;
    }
  }

  next(): Tok | null {
    this.skipWs();
    const b = this.b;
    if (this.pos >= b.length) return null;
    const s = this.pos;
    const c = b[s];
    if (c === 0x28) return { t: 'val', v: this.literal(), s, e: this.pos };
    if (c === 0x3c) {
      if (b[s + 1] === 0x3c) {
        this.pos += 2;
        return { t: '<<', s, e: this.pos };
      }
      return { t: 'val', v: this.hexString(), s, e: this.pos };
    }
    if (c === 0x3e) {
      this.pos += b[s + 1] === 0x3e ? 2 : 1;
      return { t: '>>', s, e: this.pos };
    }
    if (c === 0x5b) {
      this.pos++;
      return { t: '[', s, e: this.pos };
    }
    if (c === 0x5d) {
      this.pos++;
      return { t: ']', s, e: this.pos };
    }
    if (c === 0x7b || c === 0x7d || c === 0x29) {
      // braces only appear in PostScript functions; a stray ")" is junk
      this.pos++;
      return this.next();
    }
    if (c === 0x2f) {
      this.pos++;
      let name = '';
      while (this.pos < b.length && isRegular(b[this.pos])) {
        const ch = b[this.pos];
        if (ch === 0x23 && this.pos + 2 < b.length) {
          const code = parseInt(String.fromCharCode(b[this.pos + 1], b[this.pos + 2]), 16);
          if (!Number.isNaN(code)) {
            name += String.fromCharCode(code);
            this.pos += 3;
            continue;
          }
        }
        name += String.fromCharCode(ch);
        this.pos++;
      }
      return { t: 'val', v: new Name(name), s, e: this.pos };
    }
    let word = '';
    while (this.pos < b.length && isRegular(b[this.pos])) word += String.fromCharCode(b[this.pos++]);
    if (/^[-+.\d]+$/.test(word) && /\d/.test(word)) {
      // also tolerates malformed numbers such as "--5" or "4.-2" the way readers do
      const n = parseFloat(word.replace(/^[+-]+/, (m) => (m.includes('-') ? '-' : '')));
      return { t: 'val', v: Number.isFinite(n) ? n : 0, s, e: this.pos };
    }
    if (word === 'true' || word === 'false') return { t: 'val', v: word === 'true', s, e: this.pos };
    if (word === 'null') return { t: 'val', v: null, s, e: this.pos };
    return { t: 'kw', v: word, s, e: this.pos };
  }

  literal(): Str {
    const b = this.b;
    this.pos++; // (
    const out: number[] = [];
    let depth = 1;
    while (this.pos < b.length) {
      const c = b[this.pos++];
      if (c === 0x5c) {
        const n = b[this.pos++];
        switch (n) {
          case 0x6e: out.push(10); break;
          case 0x72: out.push(13); break;
          case 0x74: out.push(9); break;
          case 0x62: out.push(8); break;
          case 0x66: out.push(12); break;
          case 0x0d:
            if (b[this.pos] === 0x0a) this.pos++;
            break;
          case 0x0a:
            break;
          default:
            if (n >= 0x30 && n <= 0x37) {
              let v = n - 0x30;
              for (let k = 0; k < 2 && b[this.pos] >= 0x30 && b[this.pos] <= 0x37; k++) v = v * 8 + (b[this.pos++] - 0x30);
              out.push(v & 0xff);
            } else if (n !== undefined) out.push(n);
        }
      } else if (c === 0x28) {
        depth++;
        out.push(c);
      } else if (c === 0x29) {
        if (--depth === 0) break;
        out.push(c);
      } else out.push(c);
    }
    return new Str(Uint8Array.from(out), false);
  }

  hexString(): Str {
    const b = this.b;
    this.pos++; // <
    let digits = '';
    while (this.pos < b.length && b[this.pos] !== 0x3e) {
      const c = b[this.pos++];
      if (!isWs(c)) digits += String.fromCharCode(c);
    }
    this.pos++; // >
    if (digits.length % 2) digits += '0';
    const out = new Uint8Array(digits.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(digits.slice(i * 2, i * 2 + 2), 16) || 0;
    return new Str(out, true);
  }
}

/** Reads one operand value whose first token is `tok` (arrays and dictionaries recursively). */
function readValue(lx: Lexer, tok: Tok): Val | undefined {
  if (tok.t === 'val') return tok.v;
  if (tok.t === '[') {
    const arr: Val[] = [];
    for (;;) {
      const t = lx.next();
      if (!t || t.t === ']') return arr;
      if (t.t === 'kw') continue; // junk inside an array
      const v = readValue(lx, t);
      if (v !== undefined) arr.push(v);
    }
  }
  if (tok.t === '<<') {
    const map = new Map<string, Val>();
    for (;;) {
      const k = lx.next();
      if (!k || k.t === '>>') return map;
      if (k.t !== 'val' || !(k.v instanceof Name)) continue;
      const vt = lx.next();
      if (!vt || vt.t === '>>') return map;
      const v = readValue(lx, vt);
      if (v !== undefined) map.set(k.v.n, v);
    }
  }
  return undefined;
}

/** Splits decoded content-stream bytes into operators. Never throws on malformed input. */
export function parseContent(bytes: Uint8Array): Op[] {
  const lx = new Lexer(bytes);
  const ops: Op[] = [];
  let args: Val[] = [];
  let first = -1;
  for (;;) {
    const tok = lx.next();
    if (!tok) break;
    if (tok.t === 'kw') {
      const start = first >= 0 ? first : tok.s;
      if (tok.v === 'BI') {
        // inline image: key/value pairs up to ID, then raw data up to EI
        const dict = new Map<string, Val>();
        for (;;) {
          const k = lx.next();
          if (!k || (k.t === 'kw' && k.v === 'ID')) break;
          if (k.t !== 'val' || !(k.v instanceof Name)) continue;
          const vt = lx.next();
          if (!vt) break;
          const v = readValue(lx, vt);
          if (v !== undefined) dict.set(k.v.n, v);
        }
        let p = lx.pos + 1; // one white-space byte after ID
        let end = bytes.length;
        for (; p < bytes.length - 1; p++) {
          if (
            bytes[p] === 0x45 &&
            bytes[p + 1] === 0x49 &&
            (p === 0 || isWs(bytes[p - 1])) &&
            (p + 2 >= bytes.length || isWs(bytes[p + 2]) || DELIM.has(bytes[p + 2]))
          ) {
            end = p + 2;
            break;
          }
        }
        lx.pos = end;
        ops.push({ op: 'BI', args: [dict], start, end });
      } else {
        ops.push({ op: tok.v, args, start, end: tok.e });
      }
      args = [];
      first = -1;
      continue;
    }
    if (first < 0) first = tok.s;
    const v = readValue(lx, tok);
    if (v !== undefined) args.push(v);
  }
  return ops;
}

/* ---------- writing ---------- */

/** A number the way content streams want it: no exponent, at most 4 decimals. */
export function num(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const r = Math.round(n * 10000) / 10000;
  if (Object.is(r, -0) || r === 0) return '0';
  let s = r.toFixed(4);
  s = s.replace(/\.?0+$/, '');
  return s;
}

/** A literal string operand for raw bytes. */
export function literal(bytes: Uint8Array): string {
  let s = '(';
  for (const c of bytes) {
    if (c === 0x28 || c === 0x29 || c === 0x5c) s += `\\${String.fromCharCode(c)}`;
    else if (c < 32 || c > 126) s += `\\${c.toString(8).padStart(3, '0')}`;
    else s += String.fromCharCode(c);
  }
  return `${s})`;
}

export const latin1 = (s: string): Uint8Array => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
};

export interface Splice {
  start: number;
  end: number;
  text: string;
}

/** Replaces byte ranges; ranges must not overlap. */
export function splice(bytes: Uint8Array, edits: Splice[]): Uint8Array {
  const sorted = [...edits].sort((a, b) => a.start - b.start);
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const e of sorted) {
    if (e.start < at) throw new Error('overlapping content edits');
    parts.push(bytes.subarray(at, e.start));
    // keep the replacement separated from its neighbours
    parts.push(latin1(` ${e.text} `));
    at = e.end;
  }
  parts.push(bytes.subarray(at));
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/* ---------- matrices ([a b c d e f], points as row vectors like the PDF spec) ---------- */

export type M = [number, number, number, number, number, number];

export const IDENTITY: M = [1, 0, 0, 1, 0, 0];

/** First `a`, then `b`. */
export function mul(a: M, b: M): M {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

export function apply(m: M, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export function inv(m: M): M {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(m[4] * a + m[5] * c), -(m[4] * b + m[5] * d)];
}

export const matStr = (m: M) => m.map(num).join(' ');
