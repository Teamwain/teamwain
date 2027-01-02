// Ported from <upstream> scripts/security/__tests__/secret-scan.test.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// SEC-GATE-1: sken klíčů — vzory na syntetice (falešné klíče se skládají za běhu), hodnota se nikdy nevypíše, skutečný strom je čistý.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { cleanGateEnv } from '#core/checks/lib/clean-gate-env.mjs';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { scanText, looksLikePlaceholder, PATTERNS, TEAMWAIN_FIXTURES } from '../secrets.mjs';
import { scanTree, fakeKeys, runSelfTest } from '../secret-scan.mjs';
import { loadSecretAllowlist } from '../registry.mjs';
import { makeProject } from './project-helper.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'bin', 'secret-scan.mjs');
const ROOT = join(import.meta.dirname, '..', '..', '..');
const keys = fakeKeys();

describe('secret-scan', () => {
  test('sebetest: všechny případy projdou', () => {
    for (const r of runSelfTest()) assert.ok(r.ok, `${r.label}: ${r.detail}`);
  });
  test('každý druh klíče z issue se pozná, nález nese jen typ, řádek a 4 znaky', () => {
    const want = { anthropic: 'anthropic', openai: 'openai', google: 'google-api', privateKey: 'private-key', serviceAccount: 'service-account', github: 'github', resend: 'resend', botToken: 'chat-bot-token', slack: 'slack', aws: 'aws', meta: 'meta', stripe: 'stripe', cloudflare: 'cloudflare' };
    for (const [k, type] of Object.entries(want)) {
      const f = scanText(`první řádek\n${keys[k]}\n`);
      assert.equal(f.length, 1, `${k}: ${JSON.stringify(f)}`);
      assert.equal(f[0].type, type, k);
      assert.equal(f[0].line, 2, k);
      assert.deepEqual(Object.keys(f[0]).sort(), ['fp', 'line', 'prefix', 'type']);
      assert.match(f[0].fp, /^[0-9a-f]{12}$/);
      assert.equal(f[0].prefix.length, 4);
    }
  });
  test('klíč Anthropic se nehlásí ještě jednou jako OpenAI', () => assert.equal(scanText(keys.anthropic).length, 1));
  test('T18b: Stripe sk_live_, sk_test_, rk_live_, rk_test_ a whsec_ se poznají; pk_ (publishable) a odkaz Payment Linku ne', () => {
    const body = 'a1B2c3D4e5F6g7H8i9J0k1L2'; // falešné hodnoty se skládají za běhu
    for (const prefix of ['sk_live_', 'sk_test_', 'rk_live_', 'rk_test_', 'whsec_']) {
      const f = scanText(`const k = '${prefix}${body}';\n`);
      assert.deepEqual(f.map((x) => [x.type, x.line, x.prefix.length]), [['stripe', 1, 4]], prefix);
      assert.equal(JSON.stringify(f).includes(body), false, `${prefix}: hodnota nesmí být v nálezu`);
    }
    for (const ok of [`pk_live_${body}`, `pk_test_${body}`, 'https://buy.stripe.com/test_abc123XYZ', 'https://checkout.stripe.com/c/pay/cs_test_a1b2', 'whsec_', 'sk' + '_live_xxxxxxxxxxxxxxxxxxxxxxxx', 'whsec' + '_xxxxxxxxxxxxxxxxxxxxxxxx']) {
      assert.deepEqual(scanText(ok), [], ok);
    }
  });
  test('T18b mutace: bez vzoru whsec_ (nebo sk_/rk_) by test výše neprošel', () => {
    const stripe = PATTERNS.find((p) => p.type === 'stripe');
    const hit = (re, text) => { re.lastIndex = 0; return re.test(text); };
    const withoutWebhook = new RegExp(stripe.re.source.replace('|whsec', ''), 'g');
    const withoutSecret = new RegExp(stripe.re.source.replace('[sr]k_(?:live|test)|', ''), 'g');
    const whsec = ['whsec', '_a1B2c3D4e5F6g7H8i9J0k1L2'].join('');
    const sk = ['sk', '_live_a1B2c3D4e5F6g7H8i9J0k1L2'].join('');
    assert.equal(hit(stripe.re, whsec) && hit(stripe.re, sk), true);
    assert.notEqual(withoutWebhook.source, stripe.re.source);
    assert.equal(hit(withoutWebhook, whsec), false);
    assert.notEqual(withoutSecret.source, stripe.re.source);
    assert.equal(hit(withoutSecret, sk), false);
  });
  test('zástupné hodnoty a běžný text se nehlásí', () => {
    for (const t of ['sk-ant-xxxxxxxxxxxxxxxxxxxxxxxx', 'AIza...', '"private_key": "..."', '"private_key": ""', 're_engagement_notification_template', 'sk-learn is a library', 'ghp_', '12345:AA']) {
      assert.deepEqual(scanText(t), [], t);
    }
    assert.equal(looksLikePlaceholder('sk-ant-' + 'x'.repeat(30)), true);
  });
  test('CLI nad dočasným stromem: podvržený klíč v .md → exit 1 a hodnota není ve výstupu', () => {
    const dir = makeProject();
    try {
      mkdirSync(join(dir, 'docs'), { recursive: true });
      writeFileSync(join(dir, 'docs', 'postup.md'), `# Postup\nklíč: ${keys.anthropic}\n`);
      const r = spawnSync(process.execPath, [SCRIPT, `--root=${dir}`], { encoding: 'utf8', env: cleanGateEnv() });
      assert.equal(r.status, 1, r.stdout + r.stderr);
      const out = r.stdout + r.stderr;
      assert.match(out, /docs\/postup\.md:2\s+anthropic\s+sk-a/);
      assert.equal(out.includes(keys.anthropic.slice(0, 12)), false, 'výstup obsahuje víc než 4 znaky klíče');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('CLI: čistý strom → exit 0; prázdný strom → exit 2 (oslepnutí)', () => {
    const dir = makeProject();
    try {
      // the only file of the tree is the project config; hiding it from git leaves nothing to read
      execFileSync('git', ['init', '-q'], { cwd: dir, env: cleanGitEnv(), stdio: 'ignore' });
      writeFileSync(join(dir, '.git', 'info', 'exclude'), 'teamwain.config.json\n');
      const empty = spawnSync(process.execPath, [SCRIPT, `--root=${dir}`], { encoding: 'utf8', env: cleanGateEnv() });
      assert.equal(empty.status, 2, empty.stdout + empty.stderr);
      rmSync(join(dir, '.git'), { recursive: true, force: true });
      mkdirSync(dirname(join(dir, 'a', 'b.md')), { recursive: true });
      writeFileSync(join(dir, 'a', 'b.md'), 'nic tu není\n');
      const ok = spawnSync(process.execPath, [SCRIPT, `--root=${dir}`], { encoding: 'utf8', env: cleanGateEnv() });
      assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('v gitu: sledovaný dist/ se skenuje, ignorovaný ne; binární soubor se čte', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sec-git-'));
    const git = (...a) => execFileSync('git', a, { cwd: dir, env: cleanGitEnv(), stdio: 'ignore' });
    try {
      git('init', '-q');
      mkdirSync(join(dir, 'dist'), { recursive: true });
      mkdirSync(join(dir, 'build'), { recursive: true });
      writeFileSync(join(dir, '.gitignore'), 'build/\n');
      writeFileSync(join(dir, 'dist', 'x.js'), `var k = '${keys.anthropic}';\n`);
      writeFileSync(join(dir, 'build', 'y.js'), `var k = '${keys.openai}';\n`);
      writeFileSync(join(dir, 'blob.bin'), Buffer.concat([Buffer.from([0, 0]), Buffer.from(keys.github), Buffer.from([0])]));
      git('add', '-A');
      const { findings } = scanTree(dir);
      assert.deepEqual(findings.map((f) => `${f.file} ${f.type}`).sort(), ['blob.bin github', 'dist/x.js anthropic']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('allowlist je na hodnotu: každý zápis má otisk (12 hex) a důvod', () => {
    const dir = makeProject({ secretAllowlist: [{ file: 'site/firebase.ts', type: 'google-api', fingerprint: 'abcdef012345', reason: 'public Firebase web apiKey' }] });
    try {
      for (const a of loadSecretAllowlist(dir).allowlist) {
        assert.match(a.fingerprint, /^[0-9a-f]{12}$|^size$/, a.file);
        assert.ok(a.reason.trim().length >= 10, a.file);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test('skutečný strom repa je čistý (výjimky jen přes secretAllowlist s důvodem)', () => {
    // T24e (#569): the two synthetic probes of the deploy adapter tests are generated at run time now, so the real tree needs NO exception (an exception here would be a decision, not an accident)
    const allowlist = [];
    const { findings, files, unused } = scanTree(ROOT, allowlist, [...TEAMWAIN_FIXTURES, /^import\//]); // the import mirror is upstream's content (scanned upstream)
    assert.ok(files > 300, `přečteno ${files} souborů — sken oslepl?`);
    assert.deepEqual(findings.map((f) => `${f.file}:${f.line} ${f.type}`), []);
    assert.deepEqual(unused, [], 'výjimka, která nic nepotlačila');
  });
});
