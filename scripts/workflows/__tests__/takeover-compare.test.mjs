// T94g2 (#922): the optional workflow that compares one closed pull request: its rights, what a fork gets, the switch in the config and the task behind it.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { TAKEOVER_COMPARE_WORKFLOWS } from '#core/init/workflows.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { github, project, SECRET_TEXT, TRAIN } from '#core/takeover/__tests__/replay-helpers.mjs';
import { TASKS } from '../run-task.mjs';
import { run } from '../takeover-compare.mjs';
import { evalIf, ownEvent, read, runBlocks, stripComments, TEMPLATE_DIR, WF_DIR } from './wf-helpers.mjs';

const [file] = TAKEOVER_COMPARE_WORKFLOWS;
const load = (path) => { const text = stripComments(read(path)); return { text, doc: parse(text) }; };
const lib = load(join(WF_DIR, `teamwain-lib-${file}`));
const caller = load(join(TEMPLATE_DIR, file));

describe('the workflow', () => {
  test('may only read: every permission of both files, and nothing is granted to all jobs', () => {
    for (const { doc } of [lib, caller]) {
      assert.deepEqual(doc.permissions, {});
      for (const job of Object.values(doc.jobs)) assert.deepEqual([...new Set(Object.values(job.permissions))], ['read']);
    }
  });
  test('a fork gets nothing more: a closed `pull_request`, no secret, no environment, no code of the pull request', () => {
    assert.deepEqual(caller.doc.on, { pull_request: { types: ['closed'] } });
    for (const { text } of [lib, caller]) assert.doesNotMatch(text, /pull_request_target|secrets|environment:|github\.event\.pull_request|github\.head_ref|github\.sha|refs\/pull/);
    assert.deepEqual(Object.keys(lib.doc.jobs), ['compare']);
    const { steps } = lib.doc.jobs.compare;
    assert.deepEqual(steps[0].with, { ref: '${{ inputs.default-branch }}', 'persist-credentials': false });
    assert.equal(steps.filter((s) => s.uses?.startsWith('actions/checkout@')).length, 1);
    assert.deepEqual(steps.at(-1).with, { task: 'takeover-compare' });
    assert.deepEqual(runBlocks(lib.text), []);
    assert.equal(TASKS['takeover-compare'], 'scripts/workflows/takeover-compare.mjs');
  });
  test('runs only for a closed pull request of the project itself', () => {
    const own = { 'github.event_name': 'pull_request', 'github.event.action': 'closed', 'github.repository': 'acme/shop', 'inputs.repo': 'acme/shop', ...ownEvent('acme/shop') };
    const starts = (o) => evalIf(lib.doc.jobs.compare.if.replace(/^\$\{\{\s*|\s*\}\}$/g, ''), { ...own, ...o });
    assert.ok(starts({}));
    for (const bad of [{ 'github.event.action': 'opened' }, { 'github.event_name': 'push' }, { 'github.repository': 'evil/shop' }, { 'github.event.repository.fork': true }]) assert.ok(!starts(bad), JSON.stringify(bad));
  });
});

test('installed only when switched on, and it switches on nothing else: `compare` alone leaves every part off (T94j)', () => {
  const files = (takeover) => {
    const plan = buildPlan(parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', deploy: 'none' }), ...(takeover ? { takeover } : {}) }), { vars: { teamwainDir: '/srv/pin' }, ref: 'v1' });
    return Object.fromEntries(plan.files.map((f) => [f.path, f.text]));
  };
  const path = `.github/workflows/${file}`;
  assert.ok(!(path in files()), 'an ordinary project');
  const workflows = (takeover) => Object.keys(files(takeover)).filter((p) => p.startsWith('.github/workflows/'));
  for (const off of [{}, { compare: 'off' }, { readyPulls: 5 }]) assert.deepEqual(workflows(off), []);
  assert.deepEqual(workflows({ compare: 'on' }), [path]);
  assert.doesNotMatch(files({ compare: 'on' })[path], /__[A-Z_]+__/);
});

async function task(t, { gh = github([{ n: 5 }]), cfg = { takeover: { compare: 'on' } }, env = {}, event = { pull_request: { number: 5, title: SECRET_TEXT } } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tw-event-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'event.json'), JSON.stringify(event));
  const [out, summary] = [[], []];
  const code = await run({
    env: { GITHUB_TOKEN: 'token-x', GITHUB_REPOSITORY: 'acme/shop', GITHUB_EVENT_PATH: join(dir, 'event.json'), TEAMWAIN_PROJECT_ROOT: project(t, { cfg, train: { ...TRAIN, redCheckWatch: ['test'] } }), ...env },
    out: (l) => out.push(l), summary: (s) => summary.push(s), fetchImpl: gh.fetchImpl, backoffMs: 0,
  });
  assert.ok(gh.calls.every((c) => c.method === 'GET'), 'only GET');
  return { code, out: out.join('\n'), summary: summary.join(''), calls: gh.calls };
}

describe('the task', () => {
  test('compares only the pull request of the event and writes only the summary', async (t) => {
    const r = await task(t, { gh: github([{ n: 4 }, { n: 5, files: ['auth/a.js'] }]) });
    assert.equal(r.code, 0);
    assert.match(r.summary, /^### .*#5\n\n- [\s\S]*Teamwain přísnější/);
    assert.ok(!r.calls.some((c) => c.path === '/pulls' || c.path.startsWith('/pulls/4')));
    for (const text of [r.out, r.summary]) assert.ok(!text.includes('IGNORE'));
  });
  test('a failed comparison is a warning with a sentence in the summary, never a red run and never the token', async (t) => {
    for (const broken of [{ '/pulls/5': { status: 403, message: 'no token-x' } }, { '/pulls/5': { status: 404 } }, { '/pulls/5/files': { status: 429 } }]) {
      const r = await task(t, { gh: github([{ n: 5 }], { broken }) });
      assert.equal(r.code, 0);
      assert.match(r.out, /^::warning::takeover-compare: /);
      assert.match(r.summary, /#5\n\n- ./);
      assert.ok(!`${r.out}${r.summary}`.includes('token-x'));
    }
  });
  test('switched off it does nothing; a wrong wiring is an error before the network', async (t) => {
    for (const cfg of [{}, { takeover: { compare: 'off' } }]) { const r = await task(t, { cfg }); assert.deepEqual([r.code, r.calls.length, r.summary], [0, 0, '']); }
    for (const o of [{ env: { GITHUB_REPOSITORY: 'acme/other' } }, { env: { GITHUB_TOKEN: '' } }, { env: { GITHUB_EVENT_PATH: '/nowhere' } }, { event: {} }, { event: { pull_request: { number: '5' } } }]) {
      const r = await task(t, o);
      assert.deepEqual([r.code, r.calls.length], [2, 0], JSON.stringify(o));
    }
  });
});
