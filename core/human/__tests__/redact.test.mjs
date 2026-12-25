// T10g: no secret value reaches a comment. The fake tokens are built at run time so the repository holds no token-shaped literal.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { redactSecrets, safeTail, plainName, fence, REDACTED } from '../redact.mjs';

const mix = (n) => 'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5'.repeat(3).slice(0, n);
// PEM markers are put together at run time: a literal header would be (rightly) found by the secret scan of the repository
const PEM = (end, kind = '') => `-----${end} ${kind}${'PRIVATE'} KEY-----`;
const fakes = {
  github: `ghp_${mix(36)}`, githubPat: `github_pat_${mix(60)}`, anthropic: `sk-ant-${mix(40)}`, openai: `sk-${mix(48)}`, aws: `AKIA${'Q7W8E9R2T3Y4U5I6'}`,
  google: `AIza${mix(35)}`, slack: `xoxb-${mix(24)}`, jwt: `eyJ${mix(20)}.${mix(20)}.${mix(20)}`, stripe: `sk_live_${mix(24)}`,
};
describe('redactSecrets', () => {
  for (const [name, value] of Object.entries(fakes)) {
    test(`covers a ${name} token`, () => {
      const out = redactSecrets(`before ${value} after`);
      assert.ok(!out.includes(value), out);
      assert.match(out, /before .*\[redacted\].* after/);
    });
  }
  test('covers generic shapes: env assignments, Authorization, user:password@host, a private key block', () => {
    const pw = mix(20);
    for (const line of [`MY_API_TOKEN=${pw}`, `DB_PASSWORD: "${pw}"`, `Authorization: Bearer ${pw}`, `curl https://user:${pw}@example.com/x`, `export CLIENT_SECRET='${pw}'`]) {
      const out = redactSecrets(line);
      assert.ok(!out.includes(pw), `${line} -> ${out}`);
      assert.ok(out.includes(REDACTED), out);
    }
    const key = `${PEM('BEGIN')}\n${mix(30)}\n${mix(30)}\n${PEM('END')}`;
    const out = redactSecrets(`x\n${key}\ny`);
    assert.ok(!out.includes(mix(30)));
    assert.match(out, /^x\n\[redacted\]\ny$/);
  });
  test('an unterminated private key block is covered to the end', () => {
    assert.ok(!redactSecrets(`${PEM('BEGIN', 'RSA ')}\n${mix(30)}`).includes(mix(30)));
  });
  test('ordinary text and already-masked values stay readable', () => {
    assert.equal(redactSecrets('Error: unable to find version `v0`'), 'Error: unable to find version `v0`');
    assert.equal(redactSecrets('GITHUB_TOKEN: ***').includes('***') || redactSecrets('GITHUB_TOKEN: ***').includes(REDACTED), true);
    assert.equal(redactSecrets(undefined), '');
  });
});
describe('safeTail', () => {
  test('last 20 non-empty lines, no timestamps, no ANSI, secrets covered BEFORE the cut', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `2026-12-13T10:00:${String(i).padStart(2, '0')}.000Z line ${i}`);
    lines[29] = `2026-12-13T10:00:29.000Z \u001b[31mfailed with ${fakes.github}\u001b[0m`;
    const out = safeTail(`${lines.join('\n')}\n\n`);
    const got = out.split('\n');
    assert.equal(got.length, 20);
    assert.equal(got[0], 'line 10');
    assert.equal(got.at(-1), 'failed with [redacted]');
    assert.ok(!out.includes(fakes.github));
  });
  test('a very long line is cut; a secret split by the cut cannot survive because it was covered first', () => {
    const long = `${'x'.repeat(290)} ${fakes.github}`;
    const out = safeTail(long);
    assert.ok(out.length <= 302);
    assert.ok(!out.includes('ghp_'));
  });
  test('CRLF and an empty log', () => {
    assert.equal(safeTail('a\r\nb\r\n'), 'a\nb');
    assert.equal(safeTail(''), '');
  });
});
describe('plainName / fence', () => {
  test('a name from a run becomes one line without markup, secrets or control characters', () => {
    assert.equal(plainName('Deploy `x`\n<b>|[y]</b> *z*'), 'Deploy x by/b z'); // markup characters are dropped, the rest is harmless text
    assert.ok(!plainName(`job ${fakes.github}`).includes('ghp_'));
    assert.ok(plainName('a'.repeat(500)).length <= 101);
  });
  test('the fence is longer than any backtick run inside, so the content cannot close it', () => {
    assert.equal(fence('abc'), '```\nabc\n```');
    const f = fence('x\n`````\ny');
    assert.match(f, /^`{6}\n/);
    assert.match(f, /\n`{6}$/);
  });
});
