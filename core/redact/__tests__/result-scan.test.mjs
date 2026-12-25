// The check of an agent session's result (T24e, #569): the generated inline script of the two session workflows, run for real on fake results.
// Fake tokens are assembled at run time; nothing token-looking rests in this file.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { fakeKeys } from '#core/security/secret-scan-selftest.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
// scripts/ has no import alias; a computed path keeps core/ free of upward relative imports (coupling gate)
const { BEGIN, END, WORKFLOWS, blockOf, renderBlock, renderInlineScan, reportText, scanPatch } = await import(pathToFileURL(join(ROOT, 'scripts', 'workflows', 'result-scan.mjs')).href);
const keys = fakeKeys();
const SHORT = ['gh', 'p_', 'AB123456'].join(''); // too short for the scan (a stop), still redacted in the message
const patchOf = (file, ...added) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,1 +1,${added.length + 1} @@\n context\n${added.map((l) => `+${l}`).join('\n')}\n`;

describe('the generated block in the workflows is in sync', () => {
  for (const rel of WORKFLOWS) {
    test(`${rel} carries exactly the render of scripts/workflows/result-scan.mjs`, () => {
      const text = readFileSync(join(ROOT, rel), 'utf8');
      assert.equal(blockOf(text), renderBlock(), 'run: node scripts/workflows/result-scan.mjs --write');
      assert.ok(text.includes(BEGIN) && text.includes(END));
    });
    test(`${rel}: the block runs before the apply step and the comment stops on secret-found.md`, () => {
      const text = readFileSync(join(ROOT, rel), 'utf8');
      const publish = text.slice(text.indexOf('\n  publish:'));
      assert.ok(publish.indexOf(BEGIN) > 0 && publish.indexOf(BEGIN) < publish.indexOf('git apply --index'), 'scan before git apply');
      const stop = publish.indexOf('[ -f result/secret-found.md ]');
      assert.ok(stop > publish.indexOf('comment()') && stop < publish.indexOf('git apply --index'), 'the stop reads secret-found.md before the patch is applied');
      assert.doesNotMatch(publish, /sed -E 's\/gh/, 'no local sed redaction is left');
    });
    test(`${rel}: no GitHub expression or heredoc terminator inside the script`, () => {
      const script = renderInlineScan();
      assert.ok(!script.includes('${{') && !/^JS$/m.test(script));
    });
  }
});

describe('the inline script, run on a fake result', () => {
  const run = ({ patch, final = '## REPORT pro Chat\nok', config = { files: {} }, files = {} }) => {
    const dir = mkdtempSync(join(tmpdir(), 'result-scan-'));
    try {
      mkdirSync(join(dir, 'result'));
      writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(config));
      for (const [rel, text] of Object.entries(files)) writeFileSync(join(dir, rel), text);
      if (patch !== undefined) writeFileSync(join(dir, 'result', 'changes.patch'), patch);
      writeFileSync(join(dir, 'result', 'final.md'), final);
      let status = 0; let stderr = '';
      try { execFileSync(process.execPath, ['-'], { cwd: dir, input: renderInlineScan(), stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { status = e.status; stderr = String(e.stderr); }
      const names = readdirSync(join(dir, 'result')).sort();
      const read = (n) => (existsSync(join(dir, 'result', n)) ? readFileSync(join(dir, 'result', n), 'utf8') : null);
      return { status, stderr, names, found: read('secret-found.md'), clean: read('final.clean.md') };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };

  test('a clean result: the message is redacted into final.clean.md, nothing is withheld', () => {
    const r = run({ patch: patchOf('src/a.js', 'const x = 1;'), final: `## REPORT pro Chat\nDone. ${SHORT} leaked in a log` });
    assert.equal(r.found, null);
    assert.match(r.clean, /^## REPORT pro Chat\nDone\. \[REDACTED\] leaked/);
    assert.ok(!r.clean.includes(SHORT));
  });
  test('the message is cut to 20000 bytes AFTER the redaction', () => {
    const r = run({ patch: patchOf('a', 'x'), final: `${'a'.repeat(19985)} ${SHORT} ${SHORT}` });
    assert.ok(!r.clean.includes('AB12'), 'a token is not cut in half and left');
    assert.ok(Buffer.byteLength(r.clean) <= 20000);
  });
  test('a key in an ADDED line withholds everything; only file, line and type are named', () => {
    const r = run({ patch: patchOf('src/config.js', 'const a = 1;', `const k = "${keys.anthropic}";`) });
    assert.deepEqual(r.names, ['secret-found.md']);
    assert.match(r.found, /`src\/config\.js` \(řádek \d+\) — anthropic/);
    assert.ok(!r.found.includes(keys.anthropic) && !r.found.includes(keys.anthropic.slice(0, 20)));
    assert.ok(!r.stderr.includes(keys.anthropic.slice(0, 20)));
  });
  test('a key in a REMOVED or context line is not the agent\'s text', () => {
    const patch = `diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1,2 +1,1 @@\n-const k = "${keys.openai}";\n  context ${keys.github}\n+const k = process.env.K;\n`;
    assert.equal(run({ patch }).found, null);
  });
  test('a key in the final message withholds the result too', () => {
    const r = run({ patch: patchOf('a.js', 'ok'), final: `report ${keys.stripe}` });
    assert.match(r.found, /`final\.md`/);
    assert.deepEqual(r.names, ['secret-found.md']);
  });
  test('a PEM header in the patch is found', () => {
    const r = run({ patch: patchOf('k.pem', keys.privateKey) });
    assert.match(r.found, /private-key/);
  });
  test('the allowlist of the DEFAULT branch (file + type + fingerprint + reason) lets a public value through; a short reason does not', () => {
    const fp = createHash('sha256').update(keys.google).digest('hex').slice(0, 12);
    const entry = (reason) => ({ secretAllowlist: [{ file: 'src/site-config.js', type: 'google-api', fingerprint: fp, reason }] });
    const cfg = { files: { publicEndpoints: 'reg.json' } };
    const patch = patchOf('src/site-config.js', `export const apiKey = "${keys.google}";`);
    assert.equal(run({ patch, config: cfg, files: { 'reg.json': JSON.stringify(entry('public web key of the site config')) } }).found, null);
    assert.ok(run({ patch, config: cfg, files: { 'reg.json': JSON.stringify(entry('short')) } }).found);
    assert.ok(run({ patch: patchOf('other.js', `k = "${keys.google}"`), config: cfg, files: { 'reg.json': JSON.stringify(entry('public web key of the site config')) } }).found, 'the exception is for ONE file');
  });
  test('an unreadable allowlist is fail closed (exit 1, nothing published)', () => {
    const r = run({ patch: patchOf('a', 'x'), config: { files: { publicEndpoints: 'missing.json' } } });
    assert.equal(r.status, 1);
  });
});

describe('the module counterparts', () => {
  test('scanPatch maps a finding to the file of the patch', () => {
    const patch = patchOf('a.js', 'ok') + patchOf('b/c.js', `k = "${keys.slack}"`);
    const f = scanPatch(patch);
    assert.equal(f.length, 1);
    assert.equal(f[0].file, 'b/c.js');
  });
  test('reportText names places only and caps the list', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ file: `f${i}.js`, line: i + 1, type: 'github' }));
    const text = reportText(many);
    assert.match(text, /^## REPORT pro Chat/);
    assert.match(text, /a dalších 10/);
  });
});
