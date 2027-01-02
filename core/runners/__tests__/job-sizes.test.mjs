// T280 (#1641): the one list of jobs for the small GitHub machine: complete, true about the limits, used by the rendering; the defaults of a new project and the offer to an old one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jobsOf, withoutComments } from '#core/doctor/yaml-lite.mjs';
import { runInit } from '#core/init/init.mjs';
import { runSync } from '#core/init/sync.mjs';
import { CALLS, LARGE_JOBS, LONGER_LIMIT, ROOMY_MINUTES, NEW_PROJECT_RUNNERS, SMALL_JOBS, SMALL_RUNNER, STANDARD_RUNNER, fitRunners, largeBehind, rolesToOffer, shortName } from '../job-sizes.mjs';
import { HOSTED_JOBS, SLIM_MAX_MINUTES } from '../hosted-allowlist.mjs';
import { SLIM_SLOWER, estimateCost } from '../cost-guard.mjs';
import { trainNames } from '#core/train/names.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (dir, keep) => readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.yml') && keep(f)).map((f) => [f, readFileSync(join(ROOT, dir, f), 'utf8')]);
const LIB = read('.github/workflows', (f) => f.startsWith('teamwain-')).filter(([, t]) => /^ {2}workflow_call:/m.test(t)).map(([f, t]) => [shortName(f), t]);
const SLIM = { __RUNS_ON_CONTROL__: '"ubuntu-slim"', __RUNS_ON_HOSTED__: '"ubuntu-slim"', __RUNS_ON_DEPLOY__: '"ubuntu-slim"' };
// as they are rendered with the small machine: a job without a limit of its own gets one there
const TPL = read('templates/workflows', () => true).map(([f, t]) => [`template/${f}`, fitRunners(t, SLIM, `workflows/${f}`)]);
const small = Object.entries(SMALL_JOBS).flatMap(([f, jobs]) => jobs.split(' ').map((j) => `${f} › ${j}`));

/** Every job with a machine of its own: id -> { input, limit }. */
function jobs(files) {
  const out = {};
  for (const [file, text] of files) for (const j of jobsOf(text)) {
    const body = withoutComments(j.text);
    const on = /^ {4}runs-on:[ \t]*(.+)$/m.exec(body)?.[1];
    if (on) out[`${file} › ${j.id}`] = { input: /inputs\.([a-z-]+)/.exec(on)?.[1] ?? 'runs-on', limit: Number(/^ {4}timeout-minutes:[ \t]*(\d+)[ \t]*(?:#.*)?$/m.exec(body)?.[1] ?? NaN) };
  }
  return out;
}
/** What is wrong with the list for these jobs. */
const problems = (all) => Object.entries(all).flatMap(([id, { input, limit }]) => {
  const isSmall = small.includes(id); const large = LARGE_JOBS[id];
  if (isSmall === Boolean(large)) return [`${id}: must be in exactly one of SMALL_JOBS / LARGE_JOBS`];
  if (isSmall && !(limit <= (LONGER_LIMIT[id] ? SLIM_MAX_MINUTES : ROOMY_MINUTES))) return [`${id}: small, but its limit is ${limit}`];
  if (large && large[0] !== input) return [`${id}: runs on ${input}, the list says ${large[0]}`];
  return [];
});
const ALL = jobs([...LIB, ...TPL]);

test('every job is in the list exactly once, a small one has room up to the 15 minutes even when it is slower, a large one has a reason; the list names no job that is gone', () => {
  assert.ok(Object.keys(ALL).length > 150);
  assert.deepEqual(problems(ALL), []);
  assert.deepEqual(Object.keys(LONGER_LIMIT).filter((id) => !small.includes(id)), []);
  assert.deepEqual([...small, ...Object.keys(LARGE_JOBS)].filter((id) => !ALL[id]), []);
  for (const [id, [, why]] of Object.entries(LARGE_JOBS)) assert.ok(why.length > 10, id);
  for (const [id, { key }] of Object.entries(HOSTED_JOBS)) if (key === 'light') assert.ok(small.includes(id), `${id}: runners.light is the small machine`);
});

test('a new job without a place in the list, and a small job without its own limit, are found', () => {
  assert.equal(problems({ 'ack.yml › brand-new': { input: 'runs-on', limit: 5 } }).length, 1);
  assert.equal(problems({ 'ack.yml › ack': { input: 'runs-on-hosted', limit: NaN } }).length, 1);
  assert.equal(problems({ 'ack.yml › ack': { input: 'runs-on-hosted', limit: 11 } }).length, 1);
});

test('CALLS are the calls between the reusable workflows', () => {
  const real = Object.fromEntries(LIB.map(([f, t]) => [f, [...new Set([...withoutComments(t).matchAll(/^ {4}uses:.*\/(teamwain-[a-z-]+\.yml)/gm)].map((m) => shortName(m[1])))].sort()]).filter(([, c]) => c.length));
  assert.deepEqual(real, Object.fromEntries(Object.entries(CALLS).map(([f, c]) => [f, [...c].sort()])));
  assert.deepEqual(largeBehind('captain.yml', 'runs-on-hosted').sort(), ['batch.yml › finish', 'ship-one.yml › await_wf']);
  assert.deepEqual(largeBehind('captain.yml', 'runs-on'), []);
});

const cfgPath = (dir) => join(dir, 'teamwain.config.json');
const edit = (dir, fn) => { const c = JSON.parse(readFileSync(cfgPath(dir), 'utf8')); fn(c); writeFileSync(cfgPath(dir), `${JSON.stringify(c, null, 2)}\n`); return c; };
const project = (o = {}) => { const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-small-'))); assert.equal(runInit({ dir, repo: 'acme/demo', language: 'en', isPrivate: true, ...o }).code, 0); return dir; };
const CAPTAIN = trainNames({}).names.captainWorkflow;
const wf = (dir, f) => readFileSync(join(dir, '.github', 'workflows', f), 'utf8');
const machine = (text, key) => [...text.matchAll(new RegExp(`^ +${key}: '?(.+?)'?$`, 'gm'))].map((m) => m[1]);

test('a new private project: short jobs on the small machine, long ones and the gate on the standard one', () => {
  const dir = project({ deploy: 'pages' });
  assert.deepEqual(edit(dir, () => {}).runners, NEW_PROJECT_RUNNERS);
  const [s, big] = [SMALL_RUNNER, STANDARD_RUNNER].map((x) => JSON.stringify(x));
  assert.deepEqual([machine(wf(dir, CAPTAIN), 'runs-on'), machine(wf(dir, CAPTAIN), 'runs-on-hosted'), machine(wf(dir, CAPTAIN), 'gate-runs-on')], [[s], [big], [big]]);
  assert.deepEqual(machine(wf(dir, 'help.yml'), 'runs-on-hosted'), [s]);
  assert.deepEqual([machine(wf(dir, 'teamwain-nightly.yml'), 'runs-on'), machine(wf(dir, 'teamwain-nightly.yml'), 'runs-on-hosted')], [[big], [s]]);
  assert.deepEqual(machine(wf(dir, 'pr-preview.yml'), 'runs-on'), [s, big, s, s, s]);
  assert.deepEqual(machine(wf(dir, 'pr-tests.yml'), 'runs-on'), [big]);
  assert.deepEqual(jobsOf(wf(dir, 'deploy-pages.yml')).map((j) => [j.id, machine(j.text, 'runs-on')[0]]), [['build', big], ['deploy', s], ['after', undefined]], 'the build of the app has an unknown length');
  assert.deepEqual(machine(wf(dir, 'deploy-pages.yml'), 'runs-on-hosted'), [s], 'T281: the one small job after a push');
  const gate = "jobs:\n  gate:\n    runs-on: __RUNS_ON_HOSTED__\n    steps: []\n";
  assert.match(fitRunners(gate, SLIM, 'workflows/ack.yml'), /^ {4}timeout-minutes: 10\n {4}runs-on: __RUNS_ON_HOSTED__$/m);
  assert.equal(fitRunners(gate, { __RUNS_ON_HOSTED__: big }, 'workflows/ack.yml'), gate);
  assert.equal(runSync({ dir, check: true, lang: 'en' }).code, 0);
  assert.doesNotMatch(runSync({ dir, check: true, lang: 'en' }).lines.join('\n'), /saving:/);
});

test('an own server, another label and a list of labels are rendered as written, for a long job too', () => {
  const text = "jobs:\n  nightly:\n    uses: teamwain/teamwain/.github/workflows/teamwain-lib-nightly.yml@v1\n    with:\n      runs-on: '__RUNS_ON_CONTROL__'\n";
  for (const v of [['self-hosted', 'Linux'], 'ubuntu-latest', ['ubuntu-slim', 'x']]) assert.equal(fitRunners(text, { __RUNS_ON_CONTROL__: JSON.stringify(v) }, 'workflows/teamwain-nightly.yml'), text);
  assert.match(fitRunners(text, { __RUNS_ON_CONTROL__: '["ubuntu-slim"]' }, 'workflows/teamwain-nightly.yml'), /runs-on: '"ubuntu-24\.04"'/);
  const dir = project();
  const own = ['self-hosted', 'Linux', 'my-ctl'];
  edit(dir, (c) => { c.runners = { control: own, gate: ['self-hosted', 'Linux', 'my-gate'], deploy: 'ubuntu-22.04', hosted: 'ubuntu-22.04' }; });
  const before = readFileSync(cfgPath(dir), 'utf8');
  const r = runSync({ dir, lang: 'en' });
  assert.equal(r.code, 0); assert.equal(readFileSync(cfgPath(dir), 'utf8'), before);
  assert.deepEqual([...machine(wf(dir, CAPTAIN), 'runs-on'), ...machine(wf(dir, 'teamwain-nightly.yml'), 'runs-on')], [JSON.stringify(own), JSON.stringify(own)]);
  assert.deepEqual(machine(wf(dir, 'help.yml'), 'runs-on-hosted'), ['"ubuntu-22.04"']);
  assert.doesNotMatch(r.lines.join('\n'), /saving:/);
});

test('an existing project with exactly the old default: sync says what would be cheaper and why, and changes neither the config nor the machines', () => {
  const dir = project();
  edit(dir, (c) => { c.runners = { control: 'ubuntu-24.04', gate: 'ubuntu-24.04', deploy: 'ubuntu-24.04' }; });
  const before = readFileSync(cfgPath(dir), 'utf8');
  for (const [lang, word] of [['en', /a third/], ['cs', /třetinu/], ['de', /ein Drittel/]]) {
    const line = runSync({ dir, lang }).lines.find((l) => l.includes('"control": "ubuntu-slim", "hosted": "ubuntu-slim", "deploy": "ubuntu-slim"'));
    assert.match(line ?? '', word, lang);
  }
  assert.equal(readFileSync(cfgPath(dir), 'utf8'), before);
  assert.deepEqual(machine(wf(dir, CAPTAIN), 'runs-on'), ['"ubuntu-24.04"']);
  assert.deepEqual(rolesToOffer({ project: { private: false }, runners: { control: 'ubuntu-24.04' } }), [], 'a public project pays for neither');
  assert.deepEqual(rolesToOffer({ runners: { control: 'ubuntu-22.04', hosted: 'ubuntu-24.04', deploy: ['self-hosted'] } }), ['hosted']);
});

test('the cost estimate uses the price of the chosen machine, also in the multiple of the allowance', () => {
  const est = (control) => estimateCost({ config: { runners: { gate: ['self-hosted'], deploy: ['self-hosted'], control } }, isPrivate: true });
  const [slim, big] = [est('ubuntu-slim'), est('ubuntu-24.04')];
  assert.equal(slim.minutes, Math.round(big.minutes * SLIM_SLOWER), 'the small machine is slower in every mode');
  assert.ok(Math.abs(slim.usd * 3 - big.usd * SLIM_SLOWER) < 0.02); assert.ok(slim.proQuotaX < big.proQuotaX);
});

test('with the hourly chat task the estimate is the measured one (about 600 a month at one part a day), not the busy project of 2 100', () => {
  const est = (runners) => estimateCost({ config: { ai: { mode: 'chat-task' }, adapters: { deploy: 'pages' }, runners }, isPrivate: true });
  const old = est({ control: 'ubuntu-24.04', gate: 'ubuntu-24.04', deploy: 'ubuntu-24.04' });
  assert.ok(old.minutes >= 550 && old.minutes <= 650, String(old.minutes));
  const now = est(NEW_PROJECT_RUNNERS);
  assert.ok(now.minutes > old.minutes, 'the small machine is slower'); assert.ok(old.usd / now.usd > 1.8, `${old.usd} / ${now.usd}`);
  assert.equal(est({ control: ['self-hosted'], gate: ['self-hosted'], deploy: ['self-hosted'] }), null);
});
