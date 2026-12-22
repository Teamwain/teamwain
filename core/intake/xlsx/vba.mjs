// core/intake/xlsx/vba.mjs — takes the TEXT of the modules out of vbaProject.bin (MS-OVBA). Nothing is ever run or evaluated (T73a).
import { IntakeError, LIMITS } from './limits.mjs';
import { openCfb } from './cfb.mjs';

/** MS-OVBA 2.4.1 decompression, capped. */
export function decompress(data, max = LIMITS.moduleChars * 2) {
  if (data[0] !== 1) throw new IntakeError('broken');
  const out = [];
  for (let at = 1; at + 2 <= data.length && out.length < max;) {
    const header = data[at] | (data[at + 1] << 8);
    const end = Math.min(data.length, at + (header & 0x0fff) + 3);
    const chunkStart = out.length;
    at += 2;
    if (!(header & 0x8000)) { while (at < end) out.push(data[at++]); continue; }
    while (at < end) {
      const flags = data[at++];
      for (let bit = 0; bit < 8 && at < end; bit++) {
        if (!(flags & (1 << bit))) { out.push(data[at++]); continue; }
        const token = data[at] | (data[at + 1] << 8);
        at += 2;
        const done = out.length - chunkStart;
        let bits = 4;
        while (1 << bits < done) bits++;
        const length = (token & (0xffff >> bits)) + 3;
        const back = (token >> (16 - bits)) + 1;
        if (back > done || done + length > 4096) throw new IntakeError('broken');
        for (let i = 0; i < length; i++) out.push(out[out.length - back]);
      }
    }
  }
  return new Uint8Array(out);
}

/** MS-OVBA 2.4.3: is the project locked for viewing? `DPB="…"` decrypts to one zero byte when there is no password. */
export function isLocked(projectText) {
  const hex = /^DPB="([0-9A-Fa-f]{6,2000})"/m.exec(projectText)?.[1];
  if (!hex) return false;
  const b = hex.match(/../g).map((h) => parseInt(h, 16));
  const projKey = b[0] ^ b[2];
  let plain = projKey, enc1 = b[2], enc2 = b[1];
  const out = [];
  for (const byteEnc of b.slice(3)) {
    plain = byteEnc ^ ((enc2 + plain) & 0xff);
    [enc2, enc1] = [enc1, byteEnc];
    out.push(plain);
  }
  const data = out.slice((b[0] & 6) / 2);
  const length = data[0] | (data[1] << 8) | (data[2] << 16) | (data[3] << 24);
  return !(length === 1 && data[4] === 0);
}

function decoder(codePage) {
  try { return new TextDecoder(codePage === 65001 ? 'utf-8' : `windows-${codePage}`); } catch { return new TextDecoder('windows-1252'); }
}

/** The `dir` stream: a list of records `id(2) size(4) data`; PROJECTVERSION has two bytes more than its size says. */
function parseDir(dir) {
  const view = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  let text = decoder(1252), codePage = 1252;
  const modules = [];
  for (let at = 0; at + 6 <= dir.length;) {
    const id = view.getUint16(at, true);
    let size = view.getUint32(at + 2, true);
    if (id === 0x0009) size = 6;
    if (at + 6 + size > dir.length) break;
    const data = dir.subarray(at + 6, at + 6 + size);
    const current = modules.at(-1);
    if (id === 0x0003 && size >= 2) { codePage = view.getUint16(at + 6, true); text = decoder(codePage); }
    else if (id === 0x0019) modules.push({ name: text.decode(data), stream: text.decode(data), offset: 0, procedural: false });
    else if (id === 0x001a && current) current.stream = text.decode(data);
    else if (id === 0x0047 && current) current.name = new TextDecoder('utf-16le').decode(data);
    else if (id === 0x0032 && current) current.stream = new TextDecoder('utf-16le').decode(data);
    else if (id === 0x0031 && current && size >= 4) current.offset = view.getUint32(at + 6, true);
    else if (id === 0x0021 && current) current.procedural = true;
    at += 6 + size;
  }
  return { modules, text };
}

/** @returns {{ status: 'ok'|'locked'|'broken', modules: Array<{name, procedural, source}>, cut: boolean, failed: number }} never throws on content */
export function readVba(bytes, { tick = () => {} } = {}) {
  const none = (status) => ({ status, modules: [], cut: false, failed: 0 });
  try {
    const streams = openCfb(bytes, { tick });
    const project = streams.get('PROJECT');
    if (project && isLocked(new TextDecoder('windows-1252').decode(project()))) return none('locked');
    const dir = streams.get('VBA/dir');
    if (!dir) return none('broken');
    const { modules, text } = parseDir(decompress(dir()));
    const out = [];
    let failed = 0;
    for (const m of modules.slice(0, LIMITS.modules)) {
      tick();
      try {
        const raw = streams.get(`VBA/${m.stream}`)().subarray(m.offset);
        const source = text.decode(decompress(raw));
        out.push({ name: m.name, procedural: m.procedural, source: source.slice(0, LIMITS.moduleChars) });
      } catch { failed++; }
    }
    return { status: out.length || !modules.length ? 'ok' : 'broken', modules: out, cut: modules.length > LIMITS.modules || out.some((m) => m.source.length >= LIMITS.moduleChars), failed };
  } catch (e) {
    if (e instanceof IntakeError && e.code === 'timeout') throw e;
    return none('broken');
  }
}
