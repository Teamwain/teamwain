// Test helpers (T73a): builds small .xlsx / .xlsm files and a vbaProject.bin in memory - no foreign data, no binary fixtures.
import { deflateRawSync } from 'node:zlib';
import { colLetters } from '../xlsx/cells.mjs';

/** The source of a module of core/intake that will be loaded from a `data:` address: its relative imports as whole addresses. */
export const absolute = (source) => source.replace(/from '\.\/([^']+)'/g, (_, file) => `from '${new URL(`../${file}`, import.meta.url)}'`);

const enc = new TextEncoder();
const bytesOf = (v) => (typeof v === 'string' ? enc.encode(v) : v);
const le = (n, value) => { const b = Buffer.alloc(n); b.writeUIntLE(value >>> 0, 0, n); return b; };

/** `{ name: content }` -> ZIP. `declared` overrides the unpacked size written into the headers (a lying file). */
export function zip(parts, { declared = {} } = {}) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(parts)) {
    const raw = bytesOf(content), packed = deflateRawSync(raw), n = Buffer.from(name), size = declared[name] ?? raw.length;
    const head = Buffer.concat([le(4, 0x04034b50), le(2, 20), le(2, 0), le(2, 8), le(4, 0), le(4, 0), le(4, packed.length), le(4, size), le(2, n.length), le(2, 0), n]);
    central.push(Buffer.concat([le(4, 0x02014b50), le(2, 20), le(2, 20), le(2, 0), le(2, 8), le(4, 0), le(4, 0), le(4, packed.length), le(4, size), le(2, n.length), le(2, 0), le(2, 0), le(2, 0), le(2, 0), le(4, 0), le(4, offset), n]));
    local.push(head, packed);
    offset += head.length + packed.length;
  }
  const dir = Buffer.concat(central);
  return new Uint8Array(Buffer.concat([...local, dir, le(4, 0x06054b50), le(4, 0), le(2, central.length), le(2, central.length), le(4, dir.length), le(4, offset), le(2, 0)]));
}

const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const rels = (list) => `<Relationships>${list.map(([id, type, target, external]) => `<Relationship Id="${id}" Type="http://x/${type}" Target="${target}"${external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;

/** A cell value: text, number, or `{ f }` formula; `{ raw }` is written as given. */
function cell(ref, v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
  if (typeof v === 'object') return `<c r="${ref}"><f>${xml(v.f)}</f><v>0</v></c>`;
  return `<c r="${ref}" t="inlineStr"><is><t>${xml(v)}</t></is></c>`;
}

/** @param {{ sheets: Array<{name, rows, hidden?, extra?, vml?}>, names?, vba?: Uint8Array, links?: string[], parts? }} o */
export function workbook({ sheets, names = [], vba, links = [], parts = {} }) {
  const out = {};
  const wbRels = [];
  sheets.forEach((s, i) => {
    const data = s.rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cell(colLetters(x + 1) + (y + 1), v)).join('')}</row>`).join('');
    out[`xl/worksheets/sheet${i + 1}.xml`] = `<worksheet><sheetData>${data}</sheetData>${s.extra ?? ''}</worksheet>`;
    if (s.vml) {
      out[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = rels([['rId1', 'vmlDrawing', `../drawings/vml${i + 1}.vml`]]);
      out[`xl/drawings/vml${i + 1}.vml`] = s.vml;
    }
    wbRels.push([`rId${i + 1}`, 'worksheet', `worksheets/sheet${i + 1}.xml`]);
  });
  links.forEach((target, i) => {
    wbRels.push([`rIdL${i}`, 'externalLink', `externalLinks/externalLink${i + 1}.xml`]);
    out[`xl/externalLinks/externalLink${i + 1}.xml`] = '<externalLink/>';
    out[`xl/externalLinks/_rels/externalLink${i + 1}.xml.rels`] = rels([['rId1', 'externalLinkPath', target, true]]);
  });
  out['xl/workbook.xml'] = `<workbook><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"${s.hidden ? ' state="hidden"' : ''}/>`).join('')}</sheets><definedNames>${names.map(([n, ref]) => `<definedName name="${n}">${xml(ref)}</definedName>`).join('')}</definedNames></workbook>`;
  out['xl/_rels/workbook.xml.rels'] = rels(wbRels);
  if (vba) out['xl/vbaProject.bin'] = vba;
  return zip({ ...out, ...parts });
}

/** MS-OVBA container with literal tokens only (the copy tokens are covered by the vector of the specification). */
export function compress(data) {
  const out = [Buffer.from([1])];
  for (let at = 0; at < data.length; at += 3600) {
    const chunk = data.subarray(at, at + 3600), body = [];
    for (let i = 0; i < chunk.length; i += 8) body.push(Buffer.from([0]), Buffer.from(chunk.subarray(i, i + 8)));
    const b = Buffer.concat(body);
    out.push(le(2, 0xb000 | (b.length - 1)), b);
  }
  return Buffer.concat(out);
}

const record = (id, data) => Buffer.concat([le(2, id), le(4, data.length), data]);

/** The encrypted `DPB` value of MS-OVBA 2.4.3 (seed 0x10 = no ignored bytes). */
export function encryptDpb(data) {
  const seed = 0x10, projKey = 0x2a;
  let plain = projKey, enc1 = projKey ^ seed, enc2 = 2 ^ seed;
  const out = [seed, enc2, enc1];
  for (const byte of [data.length, 0, 0, 0, ...data]) {
    const e = byte ^ ((enc2 + plain) & 0xff);
    out.push(e);
    [enc2, enc1, plain] = [enc1, e, byte];
  }
  return Buffer.from(out).toString('hex').toUpperCase();
}

/** Compound File Binary with a mini stream; `tree` = `{ name: Buffer | { ...children } }`. */
export function cfb(tree) {
  const entries = [{ name: 'Root Entry', type: 5 }];
  const add = (node) => {
    let first = 0xffffffff, previous = null;
    for (const [name, value] of Object.entries(node)) {
      const e = { name, type: Buffer.isBuffer(value) ? 2 : 1, data: Buffer.isBuffer(value) ? value : null };
      const id = entries.push(e) - 1;
      if (previous) previous.right = id; else first = id;
      previous = e;
      if (e.type === 1) e.child = add(value);
    }
    return first;
  };
  entries[0].child = add(tree);
  const sectors = [], fat = [], miniFat = [], mini = [];
  const store = (data) => {
    if (!data.length) return 0xfffffffe;
    const start = sectors.length;
    for (let at = 0; at < data.length; at += 512) { const s = Buffer.alloc(512); data.copy(s, 0, at); sectors.push(s); fat.push(sectors.length); }
    fat[fat.length - 1] = 0xfffffffe;
    return start;
  };
  for (const e of entries.filter((x) => x.type === 2)) {
    e.length = e.data.length;
    if (e.length >= 4096) { e.start = store(e.data); continue; }
    e.start = miniFat.length;
    for (let at = 0; at < e.data.length; at += 64) { const s = Buffer.alloc(64); e.data.copy(s, 0, at); mini.push(s); miniFat.push(miniFat.length + 1); }
    miniFat[miniFat.length - 1] = 0xfffffffe;
  }
  const miniStream = Buffer.concat(mini);
  entries[0].start = store(miniStream);
  entries[0].length = miniStream.length;
  const table = (list) => { const b = Buffer.alloc(Math.ceil(list.length / 128) * 512, 0xff); list.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4)); return b; };
  const miniFatStart = store(table(miniFat));
  const dir = Buffer.concat(entries.map((e) => {
    const b = Buffer.alloc(128);
    b.write(e.name, 0, 'utf16le');
    b.writeUInt16LE((e.name.length + 1) * 2, 64);
    b[66] = e.type;
    for (const [at, v] of [[68, 0xffffffff], [72, e.right ?? 0xffffffff], [76, e.child ?? 0xffffffff], [116, e.start ?? 0], [120, e.length ?? 0]]) b.writeUInt32LE(v >>> 0, at);
    return b;
  }));
  const dirStart = store(dir);
  const fatStart = sectors.length;
  const header = Buffer.alloc(512, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header);
  header.writeUInt16LE(9, 30);
  header.writeUInt32LE(1, 44);
  header.writeUInt32LE(dirStart, 48);
  header.writeUInt32LE(4096, 56);
  header.writeUInt32LE(miniFatStart >>> 0, 60);
  header.writeUInt32LE(0xfffffffe, 68);
  header.fill(0xff, 76);
  header.writeUInt32LE(fatStart, 76);
  return new Uint8Array(Buffer.concat([header, ...sectors, table([...fat, 0xfffffffd])]));
}

/** `{ ModuleName: source }` -> vbaProject.bin; `password` = a locked project. */
export function vbaProject(modules, { password = false } = {}) {
  const u16 = (s) => Buffer.from(s, 'utf16le');
  const dir = [record(0x0003, le(2, 1250)), Buffer.concat([le(2, 0x0009), le(4, 4), Buffer.alloc(6)])];
  const streams = {};
  for (const [name, source] of Object.entries(modules)) {
    dir.push(record(0x0019, Buffer.from(name)), record(0x0047, u16(name)), record(0x001a, Buffer.from(name)), record(0x0032, u16(name)), record(0x0031, le(4, 5)), record(0x0021, Buffer.alloc(0)), record(0x002b, Buffer.alloc(0)));
    streams[name] = Buffer.concat([Buffer.alloc(5, 7), compress(Buffer.from(source, 'latin1'))]);
  }
  const dpb = encryptDpb(password ? [...Buffer.alloc(29, 3)] : [0]);
  return cfb({ PROJECT: Buffer.from(`ID="{0}"\r\nDPB="${dpb}"\r\n`), VBA: { dir: compress(Buffer.concat(dir)), ...streams } });
}
