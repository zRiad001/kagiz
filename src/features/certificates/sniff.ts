/** True when the bytes probably contain a signature field (cheap pre-check before parsing). */
export function mayHaveSignatures(bytes: Uint8Array): boolean {
  // Uncompressed files name the field type; files with object streams hide it, so
  // also accept any file with object streams and let the parser decide.
  const s = new TextDecoder('latin1').decode(bytes);
  return /\/FT\s*\/Sig\b|\/ByteRange|\/ObjStm/.test(s);
}
