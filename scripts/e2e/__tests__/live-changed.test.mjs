// T107 (#1235): the live test runs only what changed, and the project it leaves in the scratch repository has no timers. No network (a fake API, a fake lockfile).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { COMPARE_MAX_FILES, changedProfiles, pickChanged } from '../live/changed.mjs';
import { PROFILES } from '../live/constants.mjs';
import { main } from '../live.mjs';
import { removeDir, renderProfile, tempOut, withoutSchedules } from '../live/render.mjs';
import { buildTable } from '../live/table.mjs';
import { liveProfilesOf } from '../../release/plan.mjs';

const lockfile = () => `${JSON.stringify({ lockfileVersion: 3, requires: true, packages: {} })}\n`;
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const title = (p) => `E2E · Live · profiles=${p}`;
const api = ({ runs = [{ display_title: title('all'), conclusion: 'success', head_sha: OLD }], diff = { status: 'ahead', files: [] } } = {}) => {
  const paths = [];
  return { paths, request: async (_m, path) => { paths.push(path); return { data: path.includes('/compare/') ? diff : { workflow_runs: runs } }; } };
};

describe('which profiles changed', () => {
  test('a starter, a shared starter, a workflow, the backend: only the profiles they prove', () => {
    assert.deepEqual(changedProfiles(['templates/starter-app/python/app/main.py']), ['python-data']);
    assert.deepEqual(changedProfiles(['templates/starter-app/web/src/app.tsx']).sort(), ['web-auth', 'web-pwa']);
    assert.deepEqual(changedProfiles(['templates/starter-app/web-auth/x.ts', 'templates/backend-supabase/x.sql']), ['web-auth']);
    assert.deepEqual(changedProfiles(['templates/workflows/app-preview.yml']).sort(), ['expo', 'flutter']);
  });
  test('the rendering, the gate and the judge = every profile', () => {
    for (const f of ['actions/setup/action.yml', 'package.json', 'core/init/plan.mjs', 'core/setup/ci.mjs', 'core/templates/render.mjs', 'core/template/build.mjs', 'core/profiles/gate.mjs', 'scripts/e2e/live/run.mjs', 'scripts/e2e/live.mjs']) assert.deepEqual(changedProfiles([f]), [...PROFILES], f);
  });
  test('every folder of core/ the rendering imports is covered', () => {
    const text = readFileSync(join(import.meta.dirname, '..', 'live', 'render.mjs'), 'utf8');
    const files = [...text.matchAll(/from '#(core\/[^']+)'/g)].map((m) => m[1]);
    assert.ok(files.length >= 5);
    for (const f of files) assert.deepEqual(changedProfiles([f]), [...PROFILES], f);
  });
  test('what no judged job uses = nothing', () => {
    for (const f of ['docs/plan.md', 'templates/cs/rules/x.md', 'templates/workflows/captain.yml', 'templates/starter-app/web-internal-people/src/admin.mjs', 'core/template/__tests__/build.test.mjs', 'site/index.html']) assert.deepEqual(changedProfiles([f]), [], f);
  });
});

describe('compared with the last green run of ALL profiles', () => {
  test('a newer partial or red run does not move the base', async () => {
    const a = api({ runs: [{ display_title: title('changed'), conclusion: 'success', head_sha: 'c'.repeat(40) }, { display_title: title('all'), conclusion: 'failure', head_sha: 'd'.repeat(40) }, { display_title: title('all'), conclusion: 'success', head_sha: OLD }], diff: { status: 'ahead', files: [{ filename: 'x', previous_filename: 'templates/starter-app/ios/a.swift' }] } });
    assert.deepEqual(await pickChanged(a, { repo: 'o/r', sha: NEW }), { profiles: ['ios-swift'], since: OLD });
    assert.ok(a.paths[1].endsWith(`/compare/${OLD}...${NEW}`));
  });
  test('nothing to compare with, another history or a cut list is an error, never a silent paid run of everything', async () => {
    await assert.rejects(pickChanged(api({ runs: [] }), { repo: 'o/r', sha: NEW }), /profiles=all/);
    await assert.rejects(pickChanged(api({ diff: { status: 'diverged' } }), { repo: 'o/r', sha: NEW }), /does not follow/);
    await assert.rejects(pickChanged(api({ diff: { status: 'ahead', files: Array(COMPARE_MAX_FILES).fill({ filename: 'x' }) } }), { repo: 'o/r', sha: NEW }), /too many files/);
  });
  test('the release never reads such a run as a run of all', () => assert.notEqual(liveProfilesOf(title('changed')), 'all'));
});

describe('the step `pick`', () => {
  const pick = async (args, data) => {
    const file = join(mkdtempSync(join(tmpdir(), 'tw-pick-')), 'out');
    writeFileSync(file, '');
    const fetchImpl = async (url) => ({ ok: true, status: 200, text: async () => JSON.stringify(String(url).includes('/compare/') ? data : { workflow_runs: [{ display_title: title('all'), conclusion: 'success', head_sha: OLD }] }) });
    const code = await main(['pick', ...args], { env: { GITHUB_TOKEN: 'x', GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: file }, write: () => {}, fetchImpl });
    return { code, out: readFileSync(file, 'utf8') };
  };
  test('changed -> a list or an empty value; all and a list pass through; a bad name is refused', async () => {
    assert.deepEqual(await pick(['--profiles', 'changed', '--sha', NEW], { status: 'ahead', files: [{ filename: 'templates/starter-app/expo/App.tsx' }] }), { code: 0, out: 'profiles=expo\n' });
    assert.deepEqual(await pick(['--profiles', 'changed', '--sha', NEW], { status: 'ahead', files: [] }), { code: 0, out: 'profiles=\n' });
    assert.deepEqual(await pick(['--profiles', 'all']), { code: 0, out: 'profiles=all\n' });
    assert.equal((await pick(['--profiles', 'nope'])).code, 2);
  });
  test('the workflow really hands over `changed` when nothing was chosen', () => {
    const steps = parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '.github', 'workflows', 'e2e-live.yml'), 'utf8')).jobs.live.steps;
    assert.equal(steps.find((s) => s.id === 'pick').env.PROFILES, "${{ inputs.scenario == 'profiles' && (inputs.profiles || 'changed') || 'all' }}");
  });
  test('only a skipped profile changed (iOS without a macOS runner): no crash, and the result says that nothing was tested', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tw-ios-'));
    const [out, results, lines] = [join(dir, 'out'), join(dir, 'results.json'), []];
    assert.equal(await main(['render', '--out', out, '--profiles', 'ios-swift'], { env: {}, write: (l) => lines.push(l) }), 0, lines.join('\n'));
    assert.equal(await main(['run', '--in', out, '--run-id', '1', '--results', results], { env: { E2E_TOKEN: 'x' }, write: () => {}, fetchImpl: () => { throw new Error('no network'); } }), 0);
    const head = buildTable(JSON.parse(readFileSync(results, 'utf8')).results);
    assert.match(head, /⏭️ nothing was tested, 1 skipped/);
    assert.doesNotMatch(head, /✅/);
  });
  test('every later step that costs time waits for a non-empty list', () => {
    const steps = parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '.github', 'workflows', 'e2e-live.yml'), 'utf8')).jobs.live.steps;
    const at = steps.findIndex((s) => s.id === 'pick');
    for (const s of steps.slice(at + 1).filter((x) => !/cleanup/.test(x.run))) assert.ok(s.if?.includes("steps.pick.outputs.profiles != ''"), s.name);
  });
});

describe('the scratch project has no timers', () => {
  test('no workflow has `schedule:`; the only difference from a real project is that block', () => {
    const [a, b] = [tempOut(), tempOut()];
    try {
      const quiet = renderProfile({ profile: 'web-pwa', out: a, lockfile }).files;
      const real = renderProfile({ profile: 'web-pwa', out: b, lockfile, keepSchedules: true }).files;
      assert.deepEqual([...quiet.keys()], [...real.keys()]);
      let dropped = 0;
      for (const [path, f] of real) {
        const [was, now] = [f.data.toString('utf8'), quiet.get(path).data.toString('utf8')];
        if (!path.startsWith('.github/workflows/')) { if (!path.endsWith('manifest.json')) assert.equal(now, was, path); continue; }
        const [d1, d2] = [parse(was), parse(now)];
        assert.equal(d2.on.schedule, undefined, path);
        if (d1.on.schedule) { dropped += 1; delete d1.on.schedule; } else assert.equal(now, was, path);
        assert.deepEqual(d2, d1, path);
      }
      assert.ok(dropped > 5, 'the real project has timers');
    } finally { removeDir(a); removeDir(b); }
  });
  test('mutation: comments between the times go too, the next key stays', () => {
    assert.equal(withoutSchedules("on:\n  push:\n  schedule:\n    # a\n    - cron: '1 1 * * *'\n      timezone: 'X'\n    - cron: '2 2 * * *'\n  workflow_dispatch:\n"), 'on:\n  push:\n  workflow_dispatch:\n');
  });
});
