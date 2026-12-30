// T69a (#630): the cost line of `setup` in the real flow (`runSetup` with the fake GitHub): runners of an existing config, `run: server`, API failure, and `project.private` being recorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInit } from '#core/init/init.mjs';
import { runSetup } from '../run.mjs';
import { recordVisibility } from '../visibility.mjs';
import { DATE, SECRET, fakeGithub, noDoctor } from './fake-gh.mjs';

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-cost-')));
const run = (dir, f, raw = {}) => runSetup({ raw: { repo: 'acme/demo', projectLanguage: 'en', run: 'manual', trialIssue: 'ne', ...raw }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: { exec: f.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE } });
const cfgOf = (dir) => JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));
const costLine = (r) => r.lines.filter((l) => /Cost:/.test(l));
const isRepoRead = (cmd, args) => cmd === 'gh' && args[0] === 'api' && args[2] === 'GET' && args[3] === '/repos/acme/demo';
const reads = (f) => f.calls.filter((c) => isRepoRead(c.cmd, c.args)).length;
const installed = () => { const dir = tmp(); assert.equal(runInit({ dir, repo: 'acme/demo', language: 'en' }).code, 0); return dir; };
const edit = (dir, fn) => { const c = cfgOf(dir); fn(c); writeFileSync(join(dir, 'teamwain.config.json'), `${JSON.stringify(c, null, 2)}\n`); };

test('a new private project: the cost line appears and project.private is written by init', async () => {
  const dir = tmp();
  const r = await run(dir, fakeGithub({ isPrivate: true }));
  assert.equal(costLine(r).length, 1, r.lines.join('\n'));
  assert.equal(cfgOf(dir).project.private, true);
});
test('a new public project: no cost line, project.private is false', async () => {
  const dir = tmp();
  const r = await run(dir, fakeGithub({ isPrivate: false }));
  assert.deepEqual(costLine(r), []);
  assert.equal(cfgOf(dir).project.private, false);
});
test('the GitHub API fails: nothing is claimed, no crash, the key stays out', async () => {
  const dir = tmp();
  const f = fakeGithub({ isPrivate: true });
  const orig = f.exec;
  const r = await run(dir, { ...f, exec: (cmd, args, ...rest) => (isRepoRead(cmd, args) ? { status: 1, stdout: '', stderr: 'gh: boom (HTTP 500)' } : orig(cmd, args, ...rest)) });
  assert.deepEqual(costLine(r), []);
  assert.equal('private' in cfgOf(dir).project, false);
});
test('run: server never asks GitHub for the visibility and prints no cost line', async () => {
  const dir = tmp();
  const f = fakeGithub({ isPrivate: true });
  const r = await run(dir, f, { run: 'server' });
  assert.deepEqual(costLine(r), []);
  const g = fakeGithub({ isPrivate: true });
  await run(tmp(), g, { run: 'manual' });
  assert.equal(reads(f), reads(g) - 1, 'the one read of the visibility is missing');
});
test('an existing config with self-hosted gate / control / deploy: no warning although the repository is private', async () => {
  const dir = installed();
  edit(dir, (c) => { c.runners = { gate: ['self-hosted', 'g'], control: ['self-hosted', 'c'], deploy: ['self-hosted', 'd'] }; });
  const r = await run(dir, fakeGithub({ isPrivate: true }));
  assert.deepEqual(costLine(r), [], r.lines.join('\n'));
});
test('an existing config with hosted runners and a private repository: warning, and the visibility is recorded (an existing value is never changed)', async () => {
  const dir = installed();
  edit(dir, (c) => { c.runners = { gate: 'ubuntu-24.04', control: 'ubuntu-24.04' }; });
  const r = await run(dir, fakeGithub({ isPrivate: true }));
  assert.equal(costLine(r).length, 1, r.lines.join('\n'));
  assert.equal(cfgOf(dir).project.private, true);
  const d2 = installed();
  edit(d2, (c) => { c.project.private = false; });
  await run(d2, fakeGithub({ isPrivate: true }));
  assert.equal(cfgOf(d2).project.private, false, 'a value the person set stays');
});
test('recordVisibility keeps an inline layout and ignores a non-boolean', () => {
  const dir = tmp();
  writeFileSync(join(dir, 'teamwain.config.json'), '{\n  "project": { "repo": "a/b" }\n}\n');
  assert.equal(recordVisibility(dir, null), false);
  assert.equal(recordVisibility(dir, true), true);
  assert.equal(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'), '{\n  "project": { "private": true, "repo": "a/b" }\n}\n');
  assert.equal(recordVisibility(dir, false), false);
});
// T69a2: the recorded key must reach the installation PR (the `files` of `githubSteps`), else the doctor keeps saying "unknown".
const added = (f) => f.calls.filter((c) => c.cmd === 'git' && c.args[0] === 'add').flatMap((c) => c.args);
const settled = async (extra) => { const dir = installed(); await run(dir, fakeGithub({ isPrivate: true })); edit(dir, extra); return dir; }; // a first adoption has filled everything, so a later run has no other reason to write the config
test('adoption of an existing project without project.private: the config is in the files of the PR and holds the key', async () => {
  const dir = await settled((c) => { delete c.project.private; });
  const f = fakeGithub({ isPrivate: true });
  await run(dir, f);
  assert.equal(cfgOf(dir).project.private, true);
  assert.ok(added(f).includes('teamwain.config.json'), added(f).join(' '));
});
test('adoption of a project that already has project.private: the config is not added to the files because of it', async () => {
  const dir = await settled(() => {});
  const f = fakeGithub({ isPrivate: true, dirty: false }); // git decides what is sent (review of #1620): the settings are saved, and this run does not touch them
  const before = readFileSync(join(dir, 'teamwain.config.json'), 'utf8'), r = await run(dir, f);
  assert.equal(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'), before); assert.doesNotMatch(r.lines.join('\n'), /project\.private = /);
  assert.ok(!added(f).includes('teamwain.config.json'), added(f).join(' '));
});
