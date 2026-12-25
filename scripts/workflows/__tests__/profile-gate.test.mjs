// T14d (#318): the task `profile-gate` - pure decision, the CLI (outputs, exit codes), the allowlist entry and the declared outputs of the composite action.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';
import { parseProjectConfig } from '#core/config/index.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { CONFIG_PROFILE_IDS, PROFILE_IDS, appSection } from '#core/profiles/catalog.mjs';
import { activeProfile, gateDecision, parseForList, variableProblem } from '#core/profiles/gate.mjs';
import { main } from '../profile-gate.mjs';
import { REPO_ROOT, TASKS, resolveTask } from '../run-task.mjs';

const cfg = (app) => parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', deploy: 'pages' }), ...(app ? { app } : {}) });

describe('profile gate (pure)', () => {
  test('parseForList: config profile IDs only, no empty / unknown / repeated item', () => {
    assert.deepEqual(parseForList('expo,web-auth'), { ok: true, ids: ['expo', 'web-auth'] });
    assert.deepEqual(parseForList(CONFIG_PROFILE_IDS.join(',')).ids, [...CONFIG_PROFILE_IDS]);
    for (const bad of ['', 'unsure', 'expo,', ',expo', 'expo,expo', 'EXPO', 'expo web-auth', 'web', '__proto__', undefined, 'x'.repeat(201)]) assert.equal(parseForList(bad).ok, false, String(bad));
  });

  test('activeProfile: app.profile, else the default web-pwa (no section = today\'s beginner default); unsure is web-pwa', () => {
    assert.equal(activeProfile(cfg()), 'web-pwa');
    assert.equal(activeProfile(cfg({})), 'web-pwa');
    for (const id of PROFILE_IDS) assert.equal(activeProfile(cfg(appSection(id))), id === 'unsure' ? 'web-pwa' : id, id);
  });

  test('gateDecision: on exactly for the listed profiles', () => {
    assert.deepEqual(gateDecision(cfg({ profile: 'expo' }), ['expo', 'web-auth']), { on: true, profile: 'expo' });
    assert.deepEqual(gateDecision(cfg({ profile: 'web-pwa' }), ['expo', 'web-auth']), { on: false, profile: 'web-pwa' });
    assert.deepEqual(gateDecision(cfg(), ['web-pwa']), { on: true, profile: 'web-pwa' });
  });

  test('variableProblem: empty = fine, same = fine, other profile = mismatch, garbage = unknown', () => {
    const c = cfg({ profile: 'expo' });
    for (const v of [undefined, null, '', 'expo']) assert.equal(variableProblem(v, c), null, String(v));
    assert.deepEqual(variableProblem('web-pwa', c), { kind: 'mismatch', profile: 'expo' });
    assert.deepEqual(variableProblem('unsure', c), { kind: 'unknown', profile: 'expo' });
    assert.deepEqual(variableProblem('expo,web-auth', c), { kind: 'unknown', profile: 'expo' });
    assert.deepEqual(variableProblem('web-pwa', cfg()), null, 'no section = web-pwa');
  });
});

describe('profile-gate CLI', () => {
  const run = (argv, config = cfg({ profile: 'expo' })) => {
    const outputs = []; const log = []; const errs = [];
    const code = main(argv, { env: {}, load: () => config, out: (l) => log.push(l), err: (l) => errs.push(l), output: (o) => outputs.push(o) });
    return { code, outputs, log, errs };
  };

  test('in the profile: on=true, exit 0; out of it: on=false, exit 0 (the run is green)', () => {
    assert.deepEqual(run(['--for=expo,web-auth']).outputs, [{ on: 'true', profile: 'expo' }]);
    const off = run(['--for=web-auth']);
    assert.deepEqual([off.code, off.outputs], [0, [{ on: 'false', profile: 'expo' }]]);
    assert.match(off.log[0], /not in \[web-auth\].*skipped/);
  });

  test('bad arguments = exit 2 and no output (a typo never becomes a silent "off")', () => {
    for (const argv of [[], ['--for='], ['--for=expo', '--for=web-pwa'], ['--for=expoo'], ['expo'], ['--for=expo', '--x']]) {
      const r = run(argv);
      assert.deepEqual([r.code, r.outputs], [2, []], JSON.stringify(argv));
    }
  });

  test('an unreadable config = exit 1 and no output (never guessed as off)', () => {
    const outputs = []; const errs = [];
    const code = main(['--for=expo'], { env: {}, load: () => { throw new Error('teamwain.config.json not found: /x\nmore'); }, err: (l) => errs.push(l), out: () => {}, output: (o) => outputs.push(o) });
    assert.deepEqual([code, outputs], [1, []]);
    assert.match(errs[0], /cannot be read: teamwain\.config\.json not found/);
  });

  test('end to end through run-task: a sparse checkout with only the config, GITHUB_OUTPUT gets on/profile', () => {
    const dir = mkdtempSync(join(tmpdir(), 'teamwain-gate-'));
    writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...starterConfig({ repo: 'acme/demo', deploy: 'pages' }), app: { profile: 'web-auth' } }));
    const out = join(dir, 'out.txt');
    writeFileSync(out, '');
    const r = spawnSync(process.execPath, [join(REPO_ROOT, 'scripts/workflows/run-task.mjs'), 'profile-gate', '--for=expo,web-auth'], { env: { PATH: process.env.PATH, GITHUB_WORKSPACE: dir, GITHUB_OUTPUT: out }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(out, 'utf8'), 'on=true\nprofile=web-auth\n');
  });
});

describe('wiring', () => {
  test('the task is on the allowlist and accepts the --for argument', () => {
    assert.equal(TASKS['profile-gate'], 'scripts/workflows/profile-gate.mjs');
    assert.equal(resolveTask('profile-gate', ['--for=expo,web-auth']).ok, true);
  });

  test('the composite action declares the outputs the gate job reads (on, profile)', () => {
    const action = parse(readFileSync(join(REPO_ROOT, 'actions/run-task/action.yml'), 'utf8'));
    assert.equal(action.outputs.on.value, '${{ steps.run.outputs.on }}');
    assert.equal(action.outputs.profile.value, '${{ steps.run.outputs.profile }}');
  });

  test('parseProjectConfig refuses app.undecided with another profile than web-pwa (appConfigProblems is wired)', () => {
    assert.throws(() => cfg({ profile: 'expo', undecided: true }), /app\.undecided is only valid with profile web-pwa/);
    assert.deepEqual(cfg({ profile: 'web-pwa', undecided: true }).app, { profile: 'web-pwa', undecided: true });
    assert.throws(() => parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', deploy: 'pages' }), app: null }), /app: expected object, got null/, 'a wrong type is the schema error, not a crash');
  });
});
