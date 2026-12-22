// core/intake/xlsx/zip.mjs — a small, defensive ZIP reader for `Uint8Array` (T73a). Parts are unpacked on demand with a counted stream.
import { IntakeError, LIMITS } from './limits.mjs';

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;
const utf8 = new TextDecoder();

/** A part name must stay inside the package: no `..`, no absolute path, no drive, no backslash. */
export const unsafeName = (name) => /^[/\\]|\\|^[A-Za-z]:|(^|\/)\.\.(\/|$)|\0/.test(name);

function endRecord(b) {
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) if (u32(b, i) === 0x06054b50) return i;
  throw new IntakeError('broken');
}

async function inflate(data, max, tick) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) { await reader.cancel(); throw new IntakeError('bomb'); }
      tick();
      chunks.push(value);
    }
  } catch (e) {
    throw e instanceof IntakeError ? e : new IntakeError('broken');
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** @returns {{ names: string[], has(n: string): boolean, read(n: string): Promise<Uint8Array|null> }} */
export function openZip(bytes, { limits = LIMITS, tick = () => {} } = {}) {
  const end = endRecord(bytes);
  const count = u16(bytes, end + 10);
  let at = u32(bytes, end + 16);
  if (count === 0xffff || at === 0xffffffff) throw new IntakeError('tooBig');
  if (count > limits.entries) throw new IntakeError('tooMany');
  const entries = new Map();
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) throw new IntakeError('broken');
    const flags = u16(bytes, at + 8);
    const method = u16(bytes, at + 10);
    const packed = u32(bytes, at + 20);
    const size = u32(bytes, at + 24);
    const nameLength = u16(bytes, at + 28);
    const local = u32(bytes, at + 42);
    const name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (unsafeName(name)) throw new IntakeError('unsafePath');
    if (flags & 1) throw new IntakeError('encrypted');
    total += size;
    if (size > limits.entryBytes || total > limits.totalBytes) throw new IntakeError('bomb');
    entries.set(name, { method, packed, size, local });
    at += 46 + nameLength + u16(bytes, at + 30) + u16(bytes, at + 32);
  }
  return {
    names: [...entries.keys()],
    has: (n) => entries.has(n),
    async read(n) {
      const e = entries.get(n);
      if (!e) return null;
      tick();
      if (u32(bytes, e.local) !== 0x04034b50) throw new IntakeError('broken');
      const start = e.local + 30 + u16(bytes, e.local + 26) + u16(bytes, e.local + 28);
      if (start + e.packed > bytes.length) throw new IntakeError('broken');
      const data = bytes.subarray(start, start + e.packed);
      if (e.method === 0) { if (e.packed !== e.size) throw new IntakeError('broken'); return data; }
      if (e.method !== 8) throw new IntakeError('broken');
      return inflate(data, e.size, tick); // more than declared = a lying header
    },
  };
}
