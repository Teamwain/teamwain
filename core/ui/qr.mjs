// core/ui/qr.mjs - a minimal QR code encoder without any dependency (T48b, #546): byte mode, error correction level M, versions 1-10 (up to 213 bytes).
// It exists so that the dashboard can show a QR of the app address without a CDN or a package. The page shows it as an image (`data:` URI), so the SVG is never executed.
// Layout of the algorithm follows ISO/IEC 18004 (data -> Reed-Solomon blocks -> interleave -> zigzag placement -> best of 8 masks by penalty).

export const QR_MAX_BYTES = 213;
const VERSIONS = { min: 1, max: 10 };
// Level M, versions 1..10 (index = version - 1): error correction codewords per block and number of blocks.
const ECC_PER_BLOCK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const FORMAT_LEVEL_M = 0; // the 2 bits of level M in the format information
const QUIET_ZONE = 4;

/** Number of modules that can carry data (without the function patterns). */
export function rawModules(ver) {
  let r = (16 * ver + 128) * ver + 64;
  if (ver >= 2) { const n = Math.floor(ver / 7) + 2; r -= (25 * n - 10) * n - 55; if (ver >= 7) r -= 36; }
  return r;
}
const dataCodewords = (ver) => Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[ver - 1] * BLOCKS[ver - 1];

// --- Reed-Solomon over GF(256), polynomial 0x11D ---
function gfMul(x, y) { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z & 0xff; }
function rsDivisor(deg) {
  const r = new Array(deg).fill(0); r[deg - 1] = 1; let root = 1;
  for (let i = 0; i < deg; i++) { for (let j = 0; j < deg; j++) { r[j] = gfMul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; } root = gfMul(root, 0x02); }
  return r;
}
/** Error correction codewords of one block of data codewords. @param {number[]} data @param {number} eccLen @returns {number[]} */
export function rsRemainder(data, eccLen) {
  const div = rsDivisor(eccLen); const res = new Array(eccLen).fill(0);
  for (const b of data) { const f = b ^ res.shift(); res.push(0); div.forEach((c, i) => { res[i] ^= gfMul(c, f); }); }
  return res;
}

/** The 15 bits of the format information (level M + mask), BCH protected and masked. */
export function formatBits(mask) {
  const data = (FORMAT_LEVEL_M << 3) | mask; let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}
/** The 18 bits of the version information (versions 7+). */
export function versionBits(ver) {
  let rem = ver; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (ver << 12) | rem;
}

function alignmentPositions(ver) {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2; const size = ver * 4 + 17;
  const step = Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2; const out = [6];
  for (let p = size - 7; out.length < n; p -= step) out.splice(1, 0, p);
  return out;
}

/** The codewords (data + error correction, interleaved) of a byte string. */
function codewords(bytes, ver) {
  const cap = dataCodewords(ver) * 8; const bits = [];
  const put = (v, len) => { for (let i = len - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  put(0b0100, 4); put(bytes.length, ver < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, cap - bits.length)); put(0, (8 - (bits.length % 8)) % 8);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < dataCodewords(ver); pad ^= 0xec ^ 0x11) data.push(pad);
  const nb = BLOCKS[ver - 1]; const ecc = ECC_PER_BLOCK[ver - 1]; const raw = Math.floor(rawModules(ver) / 8);
  const shortCount = nb - (raw % nb); const shortLen = Math.floor(raw / nb); const blocks = []; let k = 0;
  for (let i = 0; i < nb; i++) {
    const len = shortLen - ecc + (i < shortCount ? 0 : 1); const d = data.slice(k, k + len); k += len;
    blocks.push({ d, e: rsRemainder(d, ecc) });
  }
  const out = [];
  for (let i = 0; i <= shortLen - ecc; i++) blocks.forEach((b) => { if (i < b.d.length) out.push(b.d[i]); });
  for (let i = 0; i < ecc; i++) blocks.forEach((b) => out.push(b.e[i]));
  return out;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Draws everything except data: finder, timing, alignment, version information. Returns the module grid and the mask of reserved modules. */
function frame(ver) {
  const size = ver * 4 + 17; const m = Array.from({ length: size }, () => new Array(size).fill(false)); const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < size && y < size) { m[y][x] = v; fn[y][x] = true; } };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  }
  const al = alignmentPositions(ver);
  al.forEach((cy, a) => al.forEach((cx, b) => {
    if ((a === 0 && b === 0) || (a === 0 && b === al.length - 1) || (a === al.length - 1 && b === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  formatCoords(size).forEach(([x, y]) => set(x, y, false)); // reserve the format areas
  set(8, size - 8, true); // the dark module
  if (ver >= 7) {
    const v = versionBits(ver);
    for (let i = 0; i < 18; i++) { const bit = ((v >>> i) & 1) === 1; const a = size - 11 + (i % 3); const b = Math.floor(i / 3); set(a, b, bit); set(b, a, bit); }
  }
  return { m, fn, size };
}

function place(m, fn, size, cw) {
  const bits = []; cw.forEach((c) => { for (let i = 7; i >= 0; i--) bits.push((c >>> i) & 1); });
  let k = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j; const up = ((right + 1) & 2) === 0; const y = up ? size - 1 - v : v;
      if (!fn[y][x] && k < bits.length) { m[y][x] = bits[k] === 1; k++; }
    }
  }
}

/** [x, y] of the 15 format bits: bit i of the first copy, then bit i of the second copy. */
function formatCoords(size) {
  const one = []; const two = [];
  for (let i = 0; i <= 5; i++) one.push([8, i]);
  one.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) one.push([14 - i, 8]);
  for (let i = 0; i < 8; i++) two.push([size - 1 - i, 8]);
  for (let i = 8; i < 15; i++) two.push([8, size - 15 + i]);
  return [...one, ...two];
}
function setFormat(m, size, mask) {
  const f = formatBits(mask); const c = formatCoords(size);
  for (let i = 0; i < 15; i++) { const bit = ((f >>> i) & 1) === 1; m[c[i][1]][c[i][0]] = bit; m[c[15 + i][1]][c[15 + i][0]] = bit; }
  m[size - 8][8] = true;
}

const FINDER_LIKE = ['10111010000', '00001011101'];
function penalty(m, size) {
  let p = 0;
  for (const get of [(a, b) => m[a][b], (a, b) => m[b][a]]) for (let a = 0; a < size; a++) {
    let n = 1; let line = String(+get(a, 0));
    for (let b = 1; b < size; b++) {
      line += +get(a, b);
      if (get(a, b) === get(a, b - 1)) { n++; if (n === 5) p += 3; else if (n > 5) p++; } else n = 1;
    }
    for (let b = 0; b + 11 <= size; b++) if (FINDER_LIKE.includes(line.slice(b, b + 11))) p += 40;
  }
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
  let dark = 0; for (const row of m) for (const c of row) if (c) dark++;
  return p + Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10; // distance from 50 % dark, in steps of 5 %
}

/**
 * @param {string} text ASCII / UTF-8 text, at most 213 bytes
 * @returns {boolean[][]} the modules (true = dark) without the quiet zone
 */
export function encodeQr(text) {
  const bytes = [...Buffer.from(String(text), 'utf8')];
  if (!bytes.length || bytes.length > QR_MAX_BYTES) throw new Error(`qr: 1..${QR_MAX_BYTES} bytes required`);
  let ver = VERSIONS.min;
  while (ver <= VERSIONS.max && 4 + (ver < 10 ? 8 : 16) + bytes.length * 8 > dataCodewords(ver) * 8) ver++;
  if (ver > VERSIONS.max) throw new Error('qr: text too long');
  const cw = codewords(bytes, ver); let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const { m, fn, size } = frame(ver); place(m, fn, size, cw);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[mask](x, y)) m[y][x] = !m[y][x];
    setFormat(m, size, mask);
    const score = penalty(m, size);
    if (!best || score < best.score) best = { score, m };
  }
  return best.m;
}

/** The SVG (a white square with one black path, the quiet zone included); only digits and path commands, so it is safe to put into an `<img>`. */
export function qrSvg(text) {
  const m = encodeQr(text); const n = m.length + QUIET_ZONE * 2; let d = '';
  m.forEach((row, y) => { let x = 0; while (x < row.length) { if (!row[x]) { x++; continue; } let e = x; while (e < row.length && row[e]) e++; d += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h${e - x}v1h-${e - x}z`; x = e; } });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
}
