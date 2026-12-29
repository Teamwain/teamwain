// core/intake/xlsx/raw.mjs — what private.mjs needs to know about a file and nobody else may see (T73d). It lives beside the result,
// not in it: JSON, a spread or a copy of the book does not carry it (and private.mjs then refuses to work).
const kept = new WeakMap();
export function keepRaw(book, raw) {
  if (raw) kept.set(book, raw);
  return book;
}
export const rawOf = (book) => kept.get(book);

/** No case, no diacritics, one form of digits and spaces. */
export const plain = (s) => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
export const RUN = /[\p{L}\p{M}\p{N}]+/gu;
/** Whole numbers 0-100 say nothing about a person and a formula makes no sense without them. */
export const isSmall = (s) => /^(?:\d|[1-9]\d|100)$/.test(s);
export const MIN_PART = 3;

/**
 * A fingerprint (64 bits, FNV in two lanes) that stands for a text in an id: the same in every language and every run. It keeps the text out of an address
 * or a log, but it is no encryption: a short number can be found by trying them all.
 */
export function fingerprint(s) {
  let a = 0x811c9dc5, b = 0x1b873593;
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ s.charCodeAt(i), 0x5bd1e995);
    b ^= b >>> 15;
  }
  return [a ^ (b >>> 13), b ^ (a >>> 16)].map((n) => (Math.imul(n ^ (n >>> 16), 0x2c1b3c6d) >>> 0).toString(16).padStart(8, '0')).join('');
}

/** The size of the table: 16 MB for a large file, less for a small one, because sixty of them may be open at once (T100e). */
const BITS = { most: 27, least: 21, perByte: 32 };
const bitsFor = (bytes) => Math.min(BITS.most, Math.max(BITS.least, Math.ceil(Math.log2(bytes * BITS.perByte))));
const hash = (s, seed, bits) => {
  let h = seed;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return (h ^ (h >>> 13)) >>> (32 - bits);
};

/**
 * Remembers every text and number of the cells as marks in a fixed table (a Bloom filter), not the values themselves.
 * It never forgets one; a rare false hit only hides a word that did not have to be hidden.
 */
export class Seen {
  #size;
  #bits;
  /** @param {number} [bytes] the size of the file */
  constructor(bytes = Infinity) { this.#size = bitsFor(bytes); this.#bits = new Uint32Array(2 ** (this.#size - 5)); }
  #mark(s) { for (const seed of [0x811c9dc5, 0x1b873593]) { const at = hash(s, seed, this.#size); this.#bits[at >>> 5] |= 1 << (at & 31); } }
  has(s) { return [0x811c9dc5, 0x1b873593].every((seed) => { const at = hash(s, seed, this.#size); return this.#bits[at >>> 5] & (1 << (at & 31)); }); }

  /** One cell: the words and numbers in it from 3 characters, and the number it stands for. */
  add(value) {
    if (value.length < MIN_PART) return;
    if (/^[1-9]\d{2,14}$/.test(value)) { this.#mark(value); return; } // most cells of a large file
    const text = plain(value);
    const number = Number(text);
    if (Number.isFinite(number)) for (const n of [Math.abs(number), Math.round(Math.abs(number))]) this.#mark(String(n));
    for (const [run] of text.matchAll(RUN)) {
      if (run.length < MIN_PART) continue;
      this.#mark(run);
      for (const [part] of run.matchAll(/\p{N}+|\p{L}+/gu)) if (part.length >= MIN_PART) this.#mark(part);
    }
    for (const [n] of text.matchAll(/\d{1,3}(?:[ .,'’]\d{3})+/g)) this.#mark(n.replace(/\D/g, '')); // 5 200 = 5200
  }
}
