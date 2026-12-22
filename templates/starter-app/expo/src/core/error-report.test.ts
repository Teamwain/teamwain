// Tests of the error report (T18a). Fake secrets are built from pieces so that no secret scanner mistakes this file for a leak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPORT_LIMITS, buildReport, cleanRepo, fingerprint, repoFromPagesUrl, reportUrl, safeUrl, sanitizeText } from './error-report.ts';

const fake = { token: ['gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join(''), mail: ['ann', '@', 'example', '.com'].join(''), jwt: ['ey', 'JhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', '.', 'abcDEF123_-xyz'].join('') };

test('the URL loses query, hash and user info', () => {
  assert.equal(safeUrl('https://app.example/list/?email=x&token=y#section'), 'https://app.example/list/');
  assert.equal(safeUrl('https://user:pw@app.example/a?b=c'), 'https://app.example/a');
  assert.equal(safeUrl('javascript:alert(1)'), '');
  assert.equal(safeUrl(42), '');
  assert.ok(safeUrl(`https://a.example/${'x'.repeat(500)}`).length <= REPORT_LIMITS.urlMax);
});

test('the text is cut to the limit and white space is folded', () => {
  const out = sanitizeText(`line1\n\n   line2 ${'y '.repeat(500)}`, 50);
  assert.equal(out.length, 50);
  assert.ok(out.endsWith('…'));
  assert.ok(!out.includes('\n'));
  assert.equal(sanitizeText(undefined, 10), '');
});

test('no e-mail, token, password or key reaches the report (message and stack)', () => {
  const err = new Error(`failed for ${fake.mail} with ${fake.token} and password=hunter2hunter2 and ${fake.jwt}`);
  err.stack = `Error: x\n    at save (https://app.example/assets/index-1.js:1:2?token=abc#h)\n    at ${fake.mail}\n    at ${fake.token}`;
  const r = buildReport({ error: err, url: `https://app.example/p?mail=${fake.mail}#top`, version: '1.2.3' });
  const all = `${r.title}\n${r.text}`;
  for (const secret of [fake.mail, fake.token, 'hunter2hunter2', fake.jwt, 'token=abc', '#top', 'mail=']) assert.ok(!all.includes(secret), secret);
  assert.match(r.text, /Page: https:\/\/app\.example\/p\n/);
  assert.match(r.text, /Version: 1\.2\.3/);
});

test('the fingerprint is stable (numbers, line numbers and build file names do not matter) and differs for another error', () => {
  const make = (msg: string, file: string) => { const e = new TypeError(msg); e.stack = `TypeError: ${msg}\n    at render (https://a.example/assets/${file}:10:20)`; return e; };
  const a = fingerprint(make('Cannot read item 17', 'index-AAA.js'));
  assert.equal(a, fingerprint(make('Cannot read item 99', 'index-BBB.js')));
  assert.notEqual(a, fingerprint(make('Something else', 'index-AAA.js')));
  assert.match(a, /^[0-9a-f]{8}$/);
  assert.ok(buildReport({ error: make('Cannot read item 1', 'i.js') }).title.endsWith(`[${a}]`));
});

test('odd inputs (string, null, empty object) give a report instead of a new error', () => {
  for (const e of ['boom', null, undefined, {}, 42]) {
    const r = buildReport({ error: e });
    assert.match(r.title, /^App error: /);
    assert.match(r.text, /Version: unknown/);
  }
});

test('the link is built only for a valid repository and stays short', () => {
  const r = buildReport({ error: new Error('x'.repeat(5000)), url: 'https://a.example/' });
  const link = reportUrl('owner/my-app', r);
  assert.match(link, /^https:\/\/github\.com\/owner\/my-app\/issues\/new\?template=app-error\.yml&labels=/);
  assert.ok(link.includes('&report='));
  assert.ok(link.length < 6000, String(link.length));
  for (const bad of ['', 'owner', 'a/b/c', 'ow ner/x', 'owner/x?y=1', '../x', 5, null]) assert.equal(reportUrl(bad, r), '', String(bad));
  assert.equal(cleanRepo(' owner/my.app '), 'owner/my.app');
});

test('the repository is read from a GitHub Pages address, nothing else', () => {
  assert.equal(repoFromPagesUrl('ann.github.io', '/my-app/index.html'), 'ann/my-app');
  assert.equal(repoFromPagesUrl('ann.github.io', '/'), '');
  assert.equal(repoFromPagesUrl('evil.example', '/my-app/'), '');
  assert.equal(repoFromPagesUrl('ann.github.io.evil.example', '/my-app/'), '');
  assert.equal(repoFromPagesUrl(undefined, undefined), '');
});
