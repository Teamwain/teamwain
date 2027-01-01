// T22a (#420): rendering of every profile (offline), the table, the profile list, the workflow file, the rotation data. No network (the lockfile maker is a fake).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { CHECKS, COMMENT_MARKER, PROFILES, skippedProfiles } from '../live/constants.mjs';
import { removeDir, renderProfile, tempOut } from '../live/render.mjs';
import { buildTable } from '../live/table.mjs';
import { pickProfiles } from '../live.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { NATIVE_STARTERS, starterFilesFor } from '#core/template/starter-native.mjs';
import { parseRotationData, evaluateRotation } from '#core/security/secret-rotation.mjs';
import { FAKE_TOKEN } from './fake-scratch-repo.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const lockfile = () => `${JSON.stringify({ lockfileVersion: 3, requires: true, packages: {} })}\n`;

describe('rendering', () => {
  // #437: the harness renders through the same `stagedInit` as the bootstrap, so a profile with a starter in NATIVE_STARTERS (python-data from T17d on) must get its starter files; the first live run
  // found `python-data` without a starter in the root (the starter was not written yet). The list of profiles comes from NATIVE_STARTERS, so a new starter is covered without a change here.
  for (const profile of Object.keys(NATIVE_STARTERS)) {
    test(`${profile}: the starter of the profile is in the rendered project (the live test builds something)`, () => {
      const out = tempOut();
      try {
        const { files } = renderProfile({ profile, out, lockfile });
        const starter = starterFilesFor(profile, { appName: `E2E ${profile}` });
        const paths = [...(starter instanceof Map ? starter.keys() : Object.keys(starter))];
        assert.ok(paths.length > 3, 'the starter has files');
        const missing = paths.filter((p) => !files.has(p));
        assert.deepEqual(missing, []);
      } finally { removeDir(out); }
    });
  }
  for (const profile of PROFILES) {
    test(`${profile}: rendered like the bootstrap, the profile is in the config, the workflows that prove it are there`, () => {
      const out = tempOut();
      try {
        const { files } = renderProfile({ profile, out, lockfile });
        const config = JSON.parse(files.get('teamwain.config.json').data.toString('utf8'));
        assert.equal(config.app.profile, profile);
        assert.ok(files.size > 40);
        for (const { workflow, jobs } of CHECKS[profile]) {
          const wf = files.get(`.github/workflows/${workflow}`);
          assert.ok(wf, `${workflow} is rendered`);
          const doc = parse(wf.data.toString('utf8'));
          for (const j of jobs) assert.ok(doc.jobs[j], `${workflow} has the job ${j}`);
        }
        for (const [path, f] of files) assert.ok(!f.data.toString('utf8').includes(FAKE_TOKEN) && !/E2E_TOKEN/.test(path), path);
        assert.match(files.get('design/brief.md').data.toString('utf8'), /\S/, 'design input written with the choice none');
      } finally { removeDir(out); }
    });
  }
  test('the list of profiles is the catalog (a new profile without checks fails here)', () => {
    assert.deepEqual([...PROFILES].sort(), Object.keys(CHECKS).sort());
  });
});

describe('profile list and skipped profiles', () => {
  test('all, a list, or a bad name', () => {
    assert.deepEqual(pickProfiles('all'), [...PROFILES]);
    assert.deepEqual(pickProfiles('expo, web-pwa'), ['expo', 'web-pwa']);
    assert.equal(pickProfiles('expo,nope'), null);
    assert.equal(pickProfiles('expo,expo'), null);
  });
  test('ios-swift is skipped with a reason unless runners.macos is set', () => {
    assert.match(skippedProfiles({})['ios-swift'], /runners\.macos/);
    assert.deepEqual(skippedProfiles({ runners: { macos: 'macos-15' } }), {});
    assert.deepEqual(Object.keys(skippedProfiles(JSON.parse(read('teamwain.config.json')))), ['ios-swift']);
  });
});

describe('result table', () => {
  const results = [
    { profile: 'web-pwa', state: 'success', checks: [{ workflow: 'deploy-pages.yml', job: 'build', state: 'success', url: 'https://github.com/o/r/actions/runs/1' }] },
    { profile: 'expo', state: 'not-green', checks: [{ workflow: 'app-build.yml', job: 'eas', state: 'skipped', url: null }, { workflow: 'app-preview.yml', job: 'preview', state: 'timeout', url: 'https://github.com/o/r/actions/runs/2' }] },
    { profile: 'ios-swift', state: 'skipped', checks: [], reason: 'no | macOS' },
  ];
  const body = buildTable(results, { runUrl: 'https://github.com/o/d/actions/runs/9', when: new Date('2026-12-15T12:34:00Z'), ref: 'v0.2.1' });
  test('profile -> job -> state -> link, the marker, the verdict', () => {
    assert.ok(body.startsWith(COMMENT_MARKER));
    assert.match(body, /\| web-pwa \| deploy-pages\.yml \/ build \| ✅ success \| \[run\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/1\) \|/);
    assert.match(body, /\| expo \| app-build\.yml \/ eas \| ⏭️ skipped \| - \|/);
    assert.match(body, /⏱️ timeout/);
    assert.match(body, /❌ 1\/2 profiles green, 1 skipped/);
    assert.match(body, /no \\\| macOS/, 'a pipe in a reason cannot break the table');
    assert.match(body, /2026-12-15 12:34 UTC/);
  });
  test('all green is announced as green, and only then', () => {
    assert.match(buildTable(results.slice(0, 1)), /✅ 1\/1 profiles green/);
    assert.match(body, /Only `success` counts/);
  });
});

describe('workflow e2e-live.yml', () => {
  const text = read('.github/workflows/e2e-live.yml');
  const doc = parse(text);
  const steps = doc.jobs.live.steps;
  const withToken = steps.filter((s) => s.env && Object.values(s.env).some((v) => String(v).includes('secrets.E2E_TOKEN')));
  test('triggers: by hand and as a called workflow (no schedule since 19. 12.), never a pull request or a push', () => {
    // 19. 12. 2026: no weekly schedule (GitHub minutes); by hand and as a step of the release only.
    assert.deepEqual(Object.keys(doc.on).sort(), ['workflow_call', 'workflow_dispatch']);
    assert.match(doc['run-name'], /format\('profiles=\{0\}', inputs\.profiles \|\| 'changed'\) \}\}$/, 'publish-public reads the profiles from the run name (T22c adds `beginner` for the other scenario)');
    assert.equal(doc.on.workflow_call.secrets.E2E_TOKEN.required, true);
    assert.equal(doc.on.workflow_dispatch.inputs.profiles.default, 'changed', 'T107 (#1235): all profiles only on purpose');
  });
  test('only main of this repository, not a fork; minimal permissions', () => {
    assert.match(doc.jobs.live.if, /github\.ref == 'refs\/heads\/main'/);
    assert.match(doc.jobs.live.if, /fork == false/);
    assert.deepEqual(doc.permissions, {});
    assert.deepEqual(doc.jobs.live.permissions, { contents: 'read', issues: 'write', actions: 'read' });
  });
  test('E2E_TOKEN is in the environment of exactly two steps (run, cleanup) and never in a command text', () => {
    assert.deepEqual(withToken.map((s) => s.name), ['Run the profiles in tovarna-e2e', 'Clean up old e2e branches']);
    assert.equal(text.match(/secrets\.E2E_TOKEN/g).length, 2, 'two `env:` uses and nothing else');
    for (const s of steps) if (s.run) assert.ok(!/secrets\./.test(s.run), `a secret in the command of "${s.name}"`);
    const render = steps.find((s) => s.name?.startsWith('Render'));
    assert.ok(!render.env?.E2E_TOKEN && !/E2E_TOKEN/.test(render.run));
  });
  test('the report step uses the token of the run, not E2E_TOKEN', () => {
    const report = steps.find((s) => s.name?.startsWith('Report'));
    assert.equal(report.env.GITHUB_TOKEN, '${{ github.token }}');
    assert.ok(!JSON.stringify(report).includes('E2E_TOKEN'));
  });
  test('every action is pinned to a full SHA that the repository already uses', () => {
    const ci = read('.github/workflows/ci.yml');
    for (const s of steps.filter((x) => x.uses)) {
      const sha = s.uses.split('@')[1];
      assert.match(sha, /^[0-9a-f]{40}$/, s.uses);
      assert.ok(ci.includes(s.uses), `${s.uses} is not used in ci.yml`);
    }
  });
  test('mutation: a token written into a command would be found by the check above', () => {
    const bad = parse(text.replace('run: node scripts/e2e/live.mjs cleanup', 'run: echo ${{ secrets.E2E_TOKEN }}'));
    assert.ok(bad.jobs.live.steps.some((s) => s.run && /secrets\./.test(s.run)));
  });
});

describe('secret rotation data and config', () => {
  const rot = JSON.parse(read('teamwain.secret-rotation.json'));
  test('E2E_TOKEN: 90 days, rotated 2026-12-15, a link to the settings, no value', () => {
    const { secrets, errors } = parseRotationData(rot);
    assert.deepEqual(errors, []);
    const t = secrets.find((s) => s.name === 'E2E_TOKEN');
    assert.equal(t.maxAgeDays, 90);
    assert.equal(t.lastRotated, '2026-12-15');
    assert.equal(t.rotateAt, 'https://github.com/settings/personal-access-tokens');
  });
  test('the doctor sees it: ok today, due-soon near the end, overdue after', () => {
    const state = (d) => evaluateRotation(rot, new Date(d)).statuses[0].state;
    assert.equal(state('2026-12-16T00:00:00Z'), 'ok');
    assert.equal(state('2027-03-05T00:00:00Z'), 'due-soon');
    assert.equal(state('2027-03-20T00:00:00Z'), 'overdue');
  });
  test('teamwain.config.json is valid and turns the rotation on', () => {
    const cfg = parseProjectConfig(JSON.parse(read('teamwain.config.json')));
    assert.equal(cfg.files.secretRotation, 'teamwain.secret-rotation.json');
  });
  test('docs/vydani.md tells how to run the live test', () => {
    assert.match(read('docs/vydani.md'), /E2E · Live profiles/);
  });
});
