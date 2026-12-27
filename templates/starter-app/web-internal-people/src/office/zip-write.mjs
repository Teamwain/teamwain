// Makes a ZIP again after some of its parts were changed (T103d, #1203): Word, PowerPoint and Excel files are ZIPs. The reader is core/intake/xlsx/zip.mjs.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(bytes) { let c = 0xffffffff; for (const b of bytes) c = TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

const deflate = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
const DAY = 0x5d9b; // a fixed date (27. 12. 2026): the same input gives the same file
function record(sig, fields) {
  const out = new DataView(new ArrayBuffer(4 + fields.reduce((n, [size]) => n + size, 0)));
  out.setUint32(0, sig, true);
  let at = 4;
  for (const [size, value] of fields) { if (size === 2) out.setUint16(at, value, true); else out.setUint32(at, value, true); at += size; }
  return new Uint8Array(out.buffer);
}

/** @param {[string, Uint8Array][]} parts in the order they should stand @returns {Promise<Uint8Array>} */
export async function writeZip(parts) {
  const chunks = [], list = [];
  let at = 0;
  const put = (b) => { chunks.push(b); at += b.length; };
  for (const [name, bytes] of parts) {
    const label = new TextEncoder().encode(name), packed = await deflate(bytes), crc = crc32(bytes), start = at;
    const common = [[2, 0x0800], [2, 8], [2, 0], [2, DAY], [4, crc], [4, packed.length], [4, bytes.length], [2, label.length], [2, 0]];
    put(record(0x04034b50, [[2, 20], ...common])); put(label); put(packed);
    list.push([record(0x02014b50, [[2, 20], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, start]]), label]);
  }
  const from = at;
  for (const [head, label] of list) { put(head); put(label); }
  const size = at - from;
  put(record(0x06054b50, [[2, 0], [2, 0], [2, list.length], [2, list.length], [4, size], [4, from], [2, 0]]));
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
