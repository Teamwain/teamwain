// T107B (#1238): the one nightly job. What must never happen: a branch deleted for a person who switched the branch cleanup off, a job done twice, a red night in a repository Teamwain is not installed in yet.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { tmp } from '#core/init/__tests__/helpers.mjs';
import { HUNT_ARTIFACT, STEPS, isSunday, newSinceHunt, planNight, run } from '../nightly-plan.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const BY_HAND = 'on:\n  workflow_dispatch:\n';
const TIMER = "on:\n  schedule:\n    - cron: '5 4 * * *'\n  workflow_dispatch:\n";
const ALL = Object.fromEntries(Object.values(STEPS).map(({ file }) => [file, BY_HAND]));
const ACTIVE = new Map(Object.keys(ALL).map((f) => [f, 'active']));
const night = (o = {}) => planNight({ files: ALL, states: ACTIVE, scheduled: true, sunday: true, ...o }).steps;
const without = (...names) => [...Object.keys(STEPS), 'sweep-branches'].filter((n) => !names.includes(n));
const state = (file, value) => { const m = new Map(ACTIVE); if (value === undefined) m.delete(file); else m.set(file, value); return m; };
const DELETING = ['branches', 'sweep-branches'];

describe('what runs tonight', () => {
  test('everything installed and switched on: all of it on Sunday, no sweep on another day', () => {
    assert.deepEqual(night(), without());
    assert.deepEqual(night({ sunday: false }), without('sweep', 'sweep-branches'));
  });
  test('THE branch cleanup switched off, deleted or unknown to GitHub: no branch is ever deleted, by the weekly sweep neither', () => {
    for (const s of ['disabled_manually', 'disabled_inactivity', 'disabled_fork', 'deleted', 'something_new', undefined]) assert.deepEqual(night({ states: state('branches-cleanup.yml', s) }), without(...DELETING), String(s));
    const { 'branches-cleanup.yml': _, ...files } = ALL;
    assert.deepEqual(night({ files }), without(...DELETING));
  });
  test('GitHub does not say what is switched off: nothing that deletes runs, the rest does', () => {
    assert.deepEqual(night({ states: null }), without('branches', 'sweep', 'sweep-branches'));
  });
  test('any other workflow switched off or deleted is left out, and only that one', () => {
    for (const [name, { file }] of Object.entries(STEPS).filter(([n]) => n !== 'branches')) {
      const gone = name === 'sweep' ? ['sweep', 'sweep-branches'] : [name];
      assert.deepEqual(night({ states: state(file, 'disabled_manually') }), without(...gone), name);
      assert.deepEqual(night({ files: { ...ALL, [file]: undefined } }), without(...gone), name);
    }
  });
  test('a file with a timer of its own does the work itself (an own cron, a file the person edited)', () => {
    assert.deepEqual(night({ files: { ...ALL, 'branches-cleanup.yml': TIMER } }), without('branches'));
    assert.deepEqual(night({ files: { ...ALL, 'night-summary.yml': TIMER } }), without('summary'));
  });
  test('schedules.trigger: worker: the Worker starts its three files', () => {
    assert.deepEqual(night({ worker: true }), without('setup', 'branches', 'health'));
  });
  test('a taken-over project without its switch: only the cleanup (it rehearses, the workflow passes --dry-run) and the hunt', () => {
    assert.deepEqual(night({ live: false }), ['branches', 'hunt']);
  });
  test('by hand: what has no dry run waits for the timer', () => {
    assert.deepEqual(night({ scheduled: false }), ['branches', 'sweep', 'health', 'summary', 'sweep-branches']);
  });
});

test('Sunday is the one of the queue data', () => {
  const at = new Date('2026-01-10T23:30:00Z'); // Saturday in UTC, Sunday in Prague
  assert.deepEqual([isSunday(at, 'UTC'), isSunday(at, 'Europe/Prague')], [false, true]);
});

describe('the hunt: only when something was merged since the last one', () => {
  const art = (created_at, head_sha, name = HUNT_ARTIFACT) => ({ name, created_at, workflow_run: { head_sha } });
  const ask = (artifacts, sha) => newSinceHunt(async () => ({ artifacts }), 'o/r', sha);
  test('the newest artifact decides, whatever the order of the answer', async () => {
    const list = [art('2026-01-01T00:00:00Z', 'a'), art('2026-01-03T00:00:00Z', 'c'), art('2026-01-02T00:00:00Z', 'b')];
    assert.deepEqual([await ask(list, 'c'), await ask(list, 'b'), await ask(list, 'd'), await ask([], 'd')], [false, true, true, true]);
    await assert.rejects(newSinceHunt(async () => ({}), 'o/r', 'a'));
  });
  test('the name is the one the hunt uploads', () => {
    const steps = parse(readFileSync(join(ROOT, '.github/workflows/teamwain-lib-flake-hunt.yml'), 'utf8')).jobs.hunt.steps;
    assert.equal(steps.find((s) => String(s.uses).startsWith('actions/upload-artifact')).with.name, HUNT_ARTIFACT);
  });
});

describe('the task', () => {
  /** A project as `init` renders it, on the disk. */
  function project(patch = (c) => c) {
    const root = tmp();
    const config = parseProjectConfig(patch(starterConfig({ repo: 'acme/demo', owner: 'acme', deploy: 'none' })));
    const plan = buildPlan(config, { vars: { teamwainDir: '/srv/pin' }, ref: 'v1.2.3' });
    assert.deepEqual(plan.errors, []);
    for (const f of [...plan.files, { path: 'teamwain.config.json', text: JSON.stringify(config) }]) { mkdirSync(join(root, f.path, '..'), { recursive: true }); writeFileSync(join(root, f.path), f.text); }
    return root;
  }
  const SUNDAY = new Date('2026-01-11T06:46:00Z');
  async function outputs(root, { code = 0, workflows, artifacts = [], event = 'schedule', now = SUNDAY, fail = () => false }) {
    const out = join(tmp(), 'out');
    writeFileSync(out, '');
    const asked = [];
    const call = async (method, path) => {
      asked.push(`${method} ${path}`);
      if (fail(path)) throw new Error('HTTP 500');
      return path.includes('/artifacts') ? { artifacts } : { workflows: workflows.map(([file, state]) => ({ path: `.github/workflows/${file}`, state })) };
    };
    assert.equal(await run({ env: { GITHUB_WORKSPACE: root, GITHUB_REPOSITORY: 'acme/demo', EVENT: event, LIVE: 'true', GITHUB_SHA: 'new', GITHUB_OUTPUT: out }, call, now, out: () => {} }), code);
    return { ...Object.fromEntries(readFileSync(out, 'utf8').trimEnd().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])), asked };
  }
  const on = Object.keys(ALL).map((f) => [f, 'active']);
  test('a rendered project: the steps between spaces, the hunt after a merge; only GET', async () => {
    const r = await outputs(project(), { workflows: on });
    assert.equal(r.steps, ' setup branches sweep health summary settle sweep-branches ');
    assert.equal(r.hunt, 'true');
    assert.ok(r.asked.every((a) => a.startsWith('GET ')));
    assert.equal((await outputs(project(), { workflows: on, artifacts: [{ name: HUNT_ARTIFACT, created_at: '2026-01-10T00:00:00Z', workflow_run: { head_sha: 'new' } }] })).hunt, 'false');
  });
  test('the cleanup switched off in GitHub, and a list that cannot be read', async () => {
    const off = await outputs(project(), { workflows: on.map(([f]) => [f, f === 'branches-cleanup.yml' ? 'disabled_manually' : 'active']) });
    assert.doesNotMatch(off.steps, / branches | sweep-branches /);
    const unread = await outputs(project(), { workflows: on, fail: (p) => p.includes('/actions/workflows') });
    assert.doesNotMatch(unread.steps, / branches | sweep /);
    assert.match(unread.steps, / summary /);
  });
  test('an own cron of the cleanup keeps its own timer, so the night leaves it out', async () => {
    const root = project((c) => ({ ...c, workflows: { ...c.workflows, branchesCleanup: { cron: '5 4 * * *' } } }));
    assert.match(readFileSync(join(root, '.github/workflows/branches-cleanup.yml'), 'utf8'), /cron: '5 4 \* \* \*'/);
    assert.doesNotMatch((await outputs(root, { workflows: on })).steps, / branches /);
  });
  test('a hunt whose history cannot be read does not run (it runs the next night)', async () => {
    assert.equal((await outputs(project(), { workflows: on, fail: (p) => p.includes('/artifacts') })).hunt, 'false');
  });
  test('settings that cannot be read: the job is red (code 2), only the summary goes out, and not for a person who switched it off', async () => {
    for (const [file, data] of [['teamwain.config.json', '{'], ['teamwain.templates.json', '{'], ['.teamwain/manifest.json', '{']]) {
      const root = project();
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), data);
      const r = await outputs(root, { workflows: on, code: 2 });
      assert.deepEqual([r.steps, r.hunt], [' summary ', 'false'], file);
      const off = on.map(([f, s]) => [f, f === 'night-summary.yml' ? 'disabled_manually' : s]);
      assert.equal((await outputs(root, { workflows: off, code: 2 })).steps, '', file);
    }
  });
  test('queue data that cannot be read or have an unknown time zone do not stop the night', async () => {
    for (const data of ['{', JSON.stringify({ timezone: 'Mars/Olympus' })]) {
      const root = project((c) => ({ ...c, files: { ...c.files, workQueue: 'deploy/work-queue.json' } }));
      mkdirSync(join(root, 'deploy'), { recursive: true });
      writeFileSync(join(root, 'deploy/work-queue.json'), data);
      assert.match((await outputs(root, { workflows: on })).steps, / branches sweep health summary /);
    }
  });
  test('a repository fresh from the template: quiet, nothing runs, nothing is asked', async () => {
    const r = await outputs(tmp(), { workflows: on });
    assert.deepEqual([r.steps, r.hunt, r.asked], ['', 'false', []]);
  });
});
