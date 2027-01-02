// Regenerates public/icons/*.png (flat colour + a lighter square). No dependency: writes PNG with node:zlib. Replace the icons with your own artwork any time.
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
};

/** `inset` = fraction of the edge kept as plain background (maskable icons need a larger safe zone). */
function png(size, inset) {
  const bg = [0x1f, 0x4f, 0xd8], fg = [0xff, 0xff, 0xff];
  const lo = Math.round(size * (inset + 0.2)), hi = size - lo;
  const row = (y) => Buffer.concat([Buffer.from([0]), ...Array.from({ length: size }, (_, x) => Buffer.from((x >= lo && x < hi && y >= lo && y < hi ? fg : bg)))]);
  const raw = Buffer.concat(Array.from({ length: size }, (_, y) => row(y)));
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync('public/icons', { recursive: true });
for (const [name, size, inset] of [['icon-192', 192, 0], ['icon-512', 512, 0], ['icon-maskable-512', 512, 0.1], ['apple-touch-icon', 180, 0]]) writeFileSync(`public/icons/${name}.png`, png(size, inset));
