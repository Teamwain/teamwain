// core/intake/xlsx/cfb.mjs — Compound File Binary (the container of vbaProject.bin and of old .xls), read only (T73a). Every chain is bounded.
import { IntakeError, LIMITS } from './limits.mjs';

export const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
export const isCfb = (b) => CFB_MAGIC.every((v, i) => b[i] === v);
const END = 0xfffffffa; // this and above = not a sector number

/** @returns {Map<string, () => Uint8Array>} stream path (`VBA/dir`) -> reader */
export function openCfb(bytes, { tick = () => {} } = {}) {
  if (bytes.length < 512 || !isCfb(bytes)) throw new IntakeError('broken');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (o) => { if (o + 4 > bytes.length) throw new IntakeError('broken'); return view.getUint32(o, true); };
  const shift = view.getUint16(30, true);
  if (shift !== 9 && shift !== 12) throw new IntakeError('broken');
  const size = 1 << shift;
  const sectors = Math.ceil(bytes.length / size) - 1; // after the header
  const offset = (n) => (n + 1) * size;
  // every FAT and DIFAT sector is a real sector of the file, named once
  const used = new Set();
  const claim = (n) => { if (n >= sectors || used.has(n)) throw new IntakeError('broken'); used.add(n); };
  const fatSectors = [];
  const addFat = (n) => { if (n < END) { claim(n); fatSectors.push(n); } };
  for (let i = 0; i < 109; i++) addFat(u32(76 + i * 4));
  for (let n = u32(68); n < END; n = u32(offset(n) + size - 4)) {
    tick();
    claim(n);
    for (let i = 0; i < size / 4 - 1; i++) addFat(u32(offset(n) + i * 4));
  }
  const fat = []; // entries past the last sector of the file mean nothing
  for (const s of fatSectors) for (let i = 0; i < size / 4 && fat.length < sectors; i++) fat.push(u32(offset(s) + i * 4));

  // streams of a real file do not share sectors; the mini stream is read once more through them
  let budget = 2 * bytes.length;
  const chain = (start, table, unit, source, base, length) => {
    const most = Math.ceil(source.length / unit);
    const seen = new Set();
    for (let n = start; n < END; n = table[n]) {
      const at = base(n);
      if (n >= table.length || at >= source.length || seen.has(n) || seen.size >= most) throw new IntakeError('broken');
      seen.add(n);
      if (seen.size % 1024 === 0) tick();
    }
    const out = new Uint8Array(Math.min(length ?? Infinity, seen.size * unit));
    if ((budget -= out.length) < 0) throw new IntakeError('tooBig');
    let at = 0;
    for (const n of seen) {
      if (at >= out.length) break;
      out.set(source.subarray(base(n), base(n) + unit).subarray(0, out.length - at), at);
      at += unit;
    }
    return out;
  };
  const regular = (start, length) => {
    if (length > LIMITS.entryBytes) throw new IntakeError('tooBig');
    return chain(start, fat, size, bytes, offset, length);
  };

  const dir = regular(u32(48));
  const entries = [];
  const d = new DataView(dir.buffer);
  for (let at = 0; at + 128 <= dir.length && entries.length < LIMITS.entries; at += 128) {
    const nameBytes = Math.min(d.getUint16(at + 64, true), 64);
    entries.push({
      name: new TextDecoder('utf-16le').decode(dir.subarray(at, at + Math.max(0, nameBytes - 2))),
      type: dir[at + 66], left: d.getUint32(at + 68, true), right: d.getUint32(at + 72, true), child: d.getUint32(at + 76, true),
      start: d.getUint32(at + 116, true), length: d.getUint32(at + 120, true),
    });
  }
  const root = entries[0];
  if (!root) throw new IntakeError('broken');
  const cutoff = u32(56);
  const miniFat = [];
  const rawMiniFat = regular(u32(60));
  const miniView = new DataView(rawMiniFat.buffer);
  const miniSectors = Math.ceil(Math.min(root.length, bytes.length) / 64);
  for (let i = 0; i + 4 <= rawMiniFat.length && miniFat.length < miniSectors; i += 4) miniFat.push(miniView.getUint32(i, true));
  let miniStream = null;
  const read = (e) => {
    if (e.length >= cutoff) return regular(e.start, e.length);
    miniStream ??= regular(root.start, root.length);
    return chain(e.start, miniFat, 64, miniStream, (n) => n * 64, e.length);
  };

  const streams = new Map();
  const seen = new Set([0]);
  const todo = [[root.child, '']];
  while (todo.length) {
    const [i, prefix] = todo.pop();
    const e = entries[i];
    if (!e || seen.has(i)) continue;
    seen.add(i);
    if (prefix.length > LIMITS.pathChars) throw new IntakeError('tooDeep'); // every stream path holds its prefix
    todo.push([e.left, prefix], [e.right, prefix]);
    if (e.type === 1) todo.push([e.child, `${prefix}${e.name}/`]);
    else if (e.type === 2) streams.set(prefix + e.name, () => read(e));
  }
  return streams;
}
