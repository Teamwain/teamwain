// T2g4b4 (#106): the two bins of the rules deploy workflow. `rules-config` writes the generated deploy config (only `firestore` and `storage`, three paths, no hook), `rules-notify` is the summary
// (port of rules-notify.mjs: the TG-1 message through the notify adapter). Files in a temp dir only; no network, no process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as configMain, rulesDeployConfig } from '../bin/rules-config.mjs';
import { main as notifyMain, rulesMessage, rulesParts } from '../bin/rules-notify.mjs';
import { DEFAULT_RULES_FILES } from '../lib/rules-autodry.mjs';

const project = (rulesFiles) => {
  const dir = mkdtempSync(join(tmpdir(), 'rc-'));
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' }, adapterOptions: { 'deploy-firebase': { projectId: 'demo-project-1', ...(rulesFiles ? { rulesFiles } : {}) } } }));
  return dir;
};
const run = (dir, argv = []) => {
  const out = []; const err = [];
  const code = configMain(['--config', join(dir, 'teamwain.config.json'), ...argv], { log: (l) => out.push(l), stderr: (l) => err.push(l) });
  return { code, out: out.join('\n'), err: err.join('\n') };
};

test('rules-config: the defaults are the three default files, a partial rulesFiles does not narrow them; only the keys firestore and storage, no hook', () => {
  assert.deepEqual(rulesDeployConfig({}), { firestore: { rules: DEFAULT_RULES_FILES[0], indexes: DEFAULT_RULES_FILES[1] }, storage: { rules: DEFAULT_RULES_FILES[2] } });
  const c = rulesDeployConfig({ rules: 'db/firestore.rules' });
  assert.deepEqual(c, { firestore: { rules: 'db/firestore.rules', indexes: DEFAULT_RULES_FILES[1] }, storage: { rules: DEFAULT_RULES_FILES[2] } });
  assert.deepEqual(Object.keys(c).sort(), ['firestore', 'storage']);
  assert.doesNotMatch(JSON.stringify(c), /predeploy|postdeploy|functions|hosting/);
});

test('rules-config bin: writes firebase.rules-deploy.json next to the config; an invalid path or file name = exit 2 and nothing written', () => {
  const dir = project({ storage: 'cfg/storage.rules' });
  try {
    const r = run(dir);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'firebase.rules-deploy.json'), 'utf8')), { firestore: { rules: 'firestore.rules', indexes: 'firestore.indexes.json' }, storage: { rules: 'cfg/storage.rules' } });
    for (const bad of [['--out', '../x.json'], ['--out', '/tmp/x.json'], ['--out', 'a b.json']]) assert.equal(run(dir, bad).code, 2, bad.join(' '));
    assert.equal(existsSync(join(dir, '..', 'x.json')), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const badDir = project({ rules: '../outside.rules' });
  try {
    const r = run(badDir);
    assert.equal(r.code, 2);
    assert.equal(existsSync(join(badDir, 'firebase.rules-deploy.json')), false);
  } finally { rmSync(badDir, { recursive: true, force: true }); }
});

test('rules message: a dry run points to the real run (the approval is the environment), a failed deploy needs a new approval, a failed early job says so; the job icons only in the detail', () => {
  const ok = { DRY_RUN: 'true', WHAT: 'all', TARGET: '73a0a5128247-all', GUARD_RESULT: 'success', TEST_RESULT: 'success', DIFF_RESULT: 'success', APPROVAL_RESULT: 'skipped', DEPLOY_RESULT: 'skipped', RUN_URL: 'https://github.com/x/y/actions/runs/1' };
  assert.match(rulesMessage(ok), /^🟡 Pravidla dry-run all hotový.*dry_run=false.*schválení prostředí/);
  assert.doesNotMatch(rulesMessage(ok), /\/schvaluji/, 'no chat command: the approval is the GitHub environment');
  assert.doesNotMatch(rulesMessage({ ...ok, DIFF_RESULT: 'failure' }), /dry_run=false/);
  assert.match(rulesMessage({ ...ok, DIFF_RESULT: 'failure' }), /^🔴 .*rozdíl živé vs hlavní větev → podívejte se do běhu, co spadlo, a nechte to opravit/);
  const real = { ...ok, DRY_RUN: 'false', APPROVAL_RESULT: 'success', DEPLOY_RESULT: 'failure' };
  assert.match(rulesMessage(real), /nové schválení/);
  assert.match(rulesMessage({ ...real, APPROVAL_RESULT: 'failure', DEPLOY_RESULT: 'skipped' }), /^🟡 Pravidla all — schválení prostředí neprošlo → spusťte workflow znovu/);
  const okReal = (what) => rulesMessage({ ...real, WHAT: what, TARGET: `73a0a5128247-${what}`, DEPLOY_RESULT: 'success' });
  assert.match(okReal('all'), /^✅ Pravidla nasazena — all; živá pravidla Firestore, Storage a indexy = hlavní větev\nhttps:/);
  assert.match(okReal('firestore-rules'), /^✅ Pravidla nasazena — firestore-rules; živá pravidla Firestore = hlavní větev/);
  assert.match(okReal('firestore-indexes'), /živé indexy Firestore = hlavní větev/);
  assert.match(okReal('storage-rules'), /živá pravidla Storage = hlavní větev/);
  assert.match(rulesMessage({ ...real, APPROVAL_RESULT: 'cancelled', DEPLOY_RESULT: 'skipped' }), /^🔴 Pravidla all — schválení nedoběhlo, běh byl zrušen → spusťte workflow znovu/);
  assert.match(rulesMessage({ ...real, APPROVAL_RESULT: 'skipped', DEPLOY_RESULT: 'skipped' }), /^🔴 Pravidla all — schválení nedoběhlo, přeskočeno/);
  assert.doesNotMatch(rulesMessage(ok), /kontrola vstupů|testy ·/, 'the job icons are not in the message');
  assert.match(rulesParts(ok).detail, /kontrola vstupů .* testy .* rozdíl živé vs hlavní větev/);
  assert.ok(!rulesMessage({ ...ok, TARGET: '73a0;rm -rf' }).includes(';'), 'the target is cleaned');
});

test('rules-notify bin: sends the message through the injected notify adapter, writes the detail to the run summary, never fails the job over a notification', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rn-'));
  try {
    const summary = join(dir, 'summary.md');
    const sent = [];
    const out = [];
    const env = { DRY_RUN: 'true', WHAT: 'all', TARGET: 'abc', GUARD_RESULT: 'success', TEST_RESULT: 'success', DIFF_RESULT: 'success', GITHUB_STEP_SUMMARY: summary };
    const code = await notifyMain([], { env, deps: { notify: { redact: (t) => t, async send({ text }) { sent.push(text); return { sent: true }; } } }, stdout: (l) => out.push(l) });
    assert.equal(code, 0);
    assert.match(readFileSync(summary, 'utf8'), /### Pravidla\nPravidla DRY-RUN — all/);
    assert.match(out[0], /^🟡 Pravidla dry-run all/);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /^🟡 Pravidla dry-run all/);
    // a failing channel never fails the job
    const failing = await notifyMain([], { env: { ...env, GITHUB_STEP_SUMMARY: '' }, deps: { notify: { redact: (t) => t, async send() { throw new Error('channel down'); } } }, stdout: () => {} });
    assert.equal(failing, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
