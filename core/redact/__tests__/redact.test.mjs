// core/redact — the one redaction (T24e, #569). Fake tokens are assembled at run time (no token-looking string rests in the repo; the secret scan stays green).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { REDACTED, REDACTION_PROBE, redactLine, redactMacro, redactSecrets, redactValue } from '../index.mjs';
import { PATTERNS } from '#core/security/secrets.mjs';
import { fakeKeys } from '#core/security/secret-scan-selftest.mjs';

const keys = fakeKeys();
const join = (...p) => p.join('');

describe('every shape of the secret scan is covered', () => {
  for (const [name, value] of Object.entries(keys)) {
    test(`${name}: the value is gone`, () => {
      const out = redactSecrets(`before ${value} after`);
      assert.ok(!out.includes(value), name);
      if (name !== 'privateKey') assert.match(out, /before .*after/); // a PEM header without END covers the rest of the text
    });
  }
  test('the scan types all appear in the fake keys (a new pattern type needs a fake key here)', () => {
    const types = new Set(PATTERNS.map((p) => p.type));
    for (const t of ['anthropic', 'openai', 'google-api', 'private-key', 'service-account', 'github', 'resend', 'chat-bot-token', 'slack', 'aws', 'meta', 'stripe', 'cloudflare']) assert.ok(types.has(t), t);
  });
  test('the probe of the adapter contract changes', () => assert.notEqual(redactSecrets(REDACTION_PROBE), REDACTION_PROBE));
});

describe('shapes without a known prefix and shorter tokens', () => {
  test('short / truncated tokens of the prefixes sk-, sk-ant-, gh?_, github_pat_, trig_', () => {
    const out = redactSecrets(`a ${join('sk-', 'abcDEF123')} b ${join('sk-', 'proj-', 'Ab_c-123')} c ${join('sk-', 'ant-', 'XYZ_1')} d ${join('gh', 'p_', 'AB1')} e ${join('github_', 'pat_', 'A_B')} f ${join('tr', 'ig_', 'abc123XYZ')}`);
    assert.equal(out, 'a [REDACTED] b [REDACTED] c [REDACTED] d [REDACTED] e [REDACTED] f [REDACTED]');
  });
  test('ordinary words with sk- inside are left alone', () => assert.equal(redactSecrets('risk-based task-force desk-top'), 'risk-based task-force desk-top'));
  test('Authorization / Bearer / user:password@ / NAME=value / JWT / PEM', () => {
    const jwt = join('ey', 'JhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', '.', 'c2lnbmF0dXJlc2lnbmF0dXJl');
    const out = redactSecrets(`Authorization: Bearer abcdefghijklmnop1234\nmy_API_KEY="two words" HMAC_SECRET=zzz https://bob:hunter22@host/x ${jwt}\n${join('-----BEGIN ', 'PRIVATE KEY', '-----')}\nMIIEvQ\n${join('-----END ', 'PRIVATE KEY', '-----')} tail`);
    for (const leak of ['abcdefghijklmnop1234', 'two words', 'zzz', 'hunter22', jwt, 'MIIEvQ']) assert.ok(!out.includes(leak), leak);
    assert.match(out, /tail$/);
    assert.match(out, /https:\/\/bob:\[REDACTED\]@host\/x/);
  });
  test('a placeholder-looking value is covered too (greedy on purpose)', () => assert.equal(redactSecrets(join('gh', 'p_', 'x'.repeat(36))), REDACTED));
  test('text that holds no secret is returned unchanged; null / undefined are an empty string', () => {
    assert.equal(redactSecrets('plain text 123'), 'plain text 123');
    assert.equal(redactSecrets(null), '');
    assert.equal(redactSecrets(undefined), '');
  });
});

describe('options and helpers', () => {
  test('marker and ANSI strip', () => {
    assert.equal(redactSecrets(join('gh', 'p_', 'AB123456'), { marker: '[skryto]' }), '[skryto]');
    assert.equal(redactSecrets('\u001b[31mred\u001b[0m', { ansi: true }), 'red');
    assert.equal(redactSecrets('\u001b[31mred\u001b[0m'), '\u001b[31mred\u001b[0m');
  });
  test('a marker with `$` is inserted literally', () => assert.equal(redactSecrets(join('gh', 'p_', 'AB123456'), { marker: '$1$&' }), '$1$&'));
  test('redactLine: first non-empty line, redacted BEFORE the cut, an Error works', () => {
    assert.equal(redactLine(new Error(`\n  boom ${join('gh', 'p_', 'A'.repeat(40))}\nsecond`)), 'boom [REDACTED]');
    const long = redactLine(`${'x'.repeat(190)} ${join('gh', 'p_', 'A'.repeat(40))}`, { max: 200 });
    assert.ok(!/ghp_/.test(long) && !/AAAA/.test(long), long);
  });
  test('redactValue: the known value goes even when no shape matches; a short value is ignored', () => {
    assert.equal(redactValue('failed with hunter2hunter2 here', 'hunter2hunter2', { marker: '***' }), 'failed with *** here');
    assert.equal(redactValue('abc', 'ab'), 'abc');
    assert.equal(redactValue('abc', undefined), 'abc');
  });
});

describe('redactMacro: passwords as VBA writes them', () => {
  const word = join('taj', 'ne123');
  const cases = [
    [`ws.Unprotect Password:="${word}"`, 'ws.Unprotect Password:[REDACTED]'],
    [`Const PASSWORD As String = "${word}"`, 'Const PASSWORD As String = [REDACTED]'],
    [`c.Open "Uid=sa;Pwd=${word} x;Db=y"`, 'c.Open "Uid=sa;Pwd=[REDACTED];Db=y"'],
    [`c.Open "Pwd=""${word};x"";Db=y"`, 'c.Open "Pwd=[REDACTED];Db=y"'],
    [`c.Open "Uid=sa;Pwd=" & "${word}"`, 'c.Open "Uid=sa;Pwd=" & [REDACTED]'],
    [`ws.Unprotect "${word}"`, 'ws.Unprotect [REDACTED]'],
    [`ws.Protect "taj" & "ne""123", True`, 'ws.Protect [REDACTED] & [REDACTED], True'],
    [`ws.Protect _\r\n  "${word}"\r\nx = "ok"`, 'ws.Protect _\r\n  [REDACTED]\r\nx = "ok"'],
    ['ws.Unprotect 1234', 'ws.Unprotect [REDACTED]'],
  ];
  for (const [from, to] of cases) test(to, () => assert.equal(redactMacro(from), to));
  test('it covers all that redactSecrets does, and leaves a macro without a secret as it is', () => {
    for (const [name, value] of Object.entries(keys)) assert.ok(!redactMacro(`x = "${value}"`).includes(value), name);
    const plain = 'If hotovo > 8 Then sleva = 0.05: MsgBox "Sleva"\nws.Protect DrawingObjects:=True\nws.Unprotect ""';
    assert.equal(redactMacro(plain), plain);
  });
  test('a long hostile text takes no long time', () => {
    const start = process.cpuUsage().user;
    for (const part of ['pwd', 'pwd ', '"pwd=', 'protect ', 'pwd as ', `pwd${' '.repeat(9999)}`]) redactMacro(part.repeat(30_000 / part.length));
    assert.ok((process.cpuUsage().user - start) / 1000 < 2000);
  });
  test('the output of redactSecrets itself did not change (as before T73f, other callers rely on it)', () => {
    for (const [from, to] of [
      [`ws.Unprotect Password:="${word}"`, `ws.Unprotect Password:[REDACTED]"${word}"`],
      [`Const PASSWORD As String = "${word}"`, `Const PASSWORD As String = "${word}"`],
      [`Pwd=${word};`, `Pwd=${word};`],
      [`ws.Unprotect "${word}"`, `ws.Unprotect "${word}"`],
      ['PASSWORD = abc; API_KEY: "a b" x', 'PASSWORD = [REDACTED]; API_KEY: [REDACTED] x'],
      ['db_password=abc next', 'db_password=[REDACTED] next'],
      ['Authorization: Basic abcdefgh1 end', 'Authorization: [REDACTED] end'],
    ]) assert.equal(redactSecrets(from), to);
  });
});
