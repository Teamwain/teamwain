// T48b (#546): the QR encoder without dependencies. Known vectors of the standard + a golden matrix that was decoded by an independent reader (zxing) when it was written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { QR_MAX_BYTES, encodeQr, formatBits, qrSvg, rawModules, rsRemainder, versionBits } from '../qr.mjs';

test('Reed-Solomon: the known example of the standard (version 1-M, "HELLO WORLD")', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(rsRemainder(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('format and version information: known values (level M mask 0 = 101010000010010; version 7 = 000111110010010100; version 10 = 001010010011010011)', () => {
  assert.equal(formatBits(0), 0b101010000010010);
  assert.equal(formatBits(5), 0b100000011001110);
  assert.equal(versionBits(7), 0b000111110010010100);
  assert.equal(versionBits(10), 0b001010010011010011);
});

test('number of data modules: known values of the standard (version 1 = 208, 2 = 359, 7 = 1568, 10 = 2768)', () => {
  assert.equal(rawModules(1), 208); assert.equal(rawModules(2), 359); assert.equal(rawModules(7), 1568); assert.equal(rawModules(10), 2768);
});

test('the sizes of the code grow with the text; the limit is 213 bytes', () => {
  assert.equal(encodeQr('https://a.b/').length, 21);
  assert.equal(encodeQr('x'.repeat(14)).length, 21); // version 1-M holds 14 bytes, the 15th goes to version 2
  assert.equal(encodeQr('x'.repeat(15)).length, 25);
  assert.equal(encodeQr('x'.repeat(QR_MAX_BYTES)).length, 57);
  assert.throws(() => encodeQr('x'.repeat(QR_MAX_BYTES + 1)), /qr/);
  assert.throws(() => encodeQr(''), /qr/);
});

test('golden: the matrix of a typical address is stable (decoded back to the same text by an independent reader on 2026-12-17)', () => {
  const rows = encodeQr('https://acme.github.io/demo/').map((r) => r.map((c) => (c ? '1' : '0')).join('')).join('\n');
  assert.equal(createHash('sha256').update(rows).digest('hex'), 'c832e8e7deea8b744f371430f08166fc6c70161cf35e3a6e0328b9b922f8e1c4');
  // the three finder patterns: 7x7 rings in the corners
  const m = encodeQr('https://acme.github.io/demo/'); const n = m.length;
  for (const [x0, y0] of [[0, 0], [n - 7, 0], [0, n - 7]]) { assert.ok(m[y0][x0] && m[y0 + 3][x0 + 3] && !m[y0 + 1][x0 + 1] && m[y0 + 6][x0 + 6]); }
});

test('the SVG is a closed shape: a white square and one black path, no script, no link, no external file', () => {
  const svg = qrSvg('https://acme.github.io/demo/');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 37 37" shape-rendering="crispEdges"><rect width="37" height="37" fill="#fff"\/><path fill="#000" d="[MhvzHV0-9 -]+"\/><\/svg>$/);
  assert.doesNotMatch(svg, /script|href|xlink|http:\/\/(?!www\.w3\.org)|https:/i);
  assert.ok(svg.length < 20000);
});
