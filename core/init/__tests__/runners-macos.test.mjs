// T14i2 (#356): `runners.macos` -> `__RUNS_ON_MACOS__` of the job `ios` (app-build.yml). Default = the former literal byte for byte; a config value flows through; the doctor notes / warns.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { loadSchema, parseProjectConfig } from '#core/config/index.mjs';
import { DEFAULT_MACOS_RUNNER, isHostedMacos, macosRunner, macosRunsOn } from '#core/config/runners-macos.mjs';
import { BEGINNER } from '#core/template/profile.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { workflowValues } from '#core/init/workflows.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const TEMPLATE = readFileSync(join(ROOT, 'templates', 'workflows', 'app-build.yml'), 'utf8');
const base = () => starterConfig({ repo: 'acme/demo', ...BEGINNER });
const configOf = (runners) => parseProjectConfig({ ...base(), ...(runners === undefined ? {} : { runners }) });
/** The `app-build.yml` the plan renders for a config (the whole pipeline: filler included). */
function rendered(config) {
  const plan = buildPlan(config, { vars: { teamwainDir: '/srv/pin' }, ref: 'v1' });
  assert.deepEqual([plan.errors, plan.missing], [[], []]);
  return plan.files.find((f) => f.path === '.github/workflows/teamwain-app-build.yml' || f.path.endsWith('/app-build.yml'))?.text;
}
/** What the rendered job `ios` has to keep: its `runs-on` equals `expected`. Problems of a text, empty = fine (used on the real template and on a mutant). */
const runnerProblems = (text, expected) => {
  const out = [];
  const ro = parse(text)?.jobs?.ios?.['runs-on'];
  if (JSON.stringify(ro) !== JSON.stringify(expected)) out.push(`runs-on is ${JSON.stringify(ro)}, expected ${JSON.stringify(expected)}`);
  return out;
};

describe('runners.macos (T14i2)', () => {
  test('the template carries the placeholder, no literal label', () => {
    assert.match(TEMPLATE, /^ {4}runs-on: __RUNS_ON_MACOS__$/m);
    assert.doesNotMatch(TEMPLATE.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'), /macos-\d/, 'no literal label outside comments');
  });

  test('not set = the former output BYTE FOR BYTE (a bare `runs-on: macos-15`; sync --check stays clean for projects without the key)', () => {
    assert.equal(DEFAULT_MACOS_RUNNER, 'macos-15');
    const text = rendered(configOf());
    assert.ok(text.includes('\n    runs-on: macos-15\n'), 'the legacy line');
    assert.ok(!/__[A-Z0-9_]+__/.test(text), 'no placeholder left behind');
    // an explicit default renders the same bytes as the missing key
    assert.equal(rendered(configOf({ macos: 'macos-15' })), text);
    assert.deepEqual(runnerProblems(text, 'macos-15'), []);
  });

  test('a custom value flows into the job: a label, a newer image, a list of labels of an own runner', () => {
    assert.deepEqual(runnerProblems(rendered(configOf({ macos: 'macos-26' })), 'macos-26'), []);
    assert.deepEqual(runnerProblems(rendered(configOf({ macos: ['self-hosted', 'macOS', 'ARM64'] })), ['self-hosted', 'macOS', 'ARM64']), []);
    assert.ok(rendered(configOf({ macos: 'macos-26' })).includes('\n    runs-on: macos-26\n'));
  });

  test('mutation: the literal label back in the template (the protection off) turns the custom-value check red', () => {
    const mutant = (runner) => rendered(configOf({ macos: runner })).replace(`runs-on: ${macosRunsOn(runner)}\n`, 'runs-on: macos-15\n');
    assert.notDeepEqual(runnerProblems(mutant('macos-26'), 'macos-26'), []);
    assert.deepEqual(runnerProblems(mutant('macos-15'), 'macos-15'), [], 'the default cannot tell the difference (that is why the custom value is tested)');
  });

  test('values: the default is bare, a list is JSON, an odd string is quoted JSON (never free text into YAML)', () => {
    assert.equal(workflowValues(configOf(), { ref: 'v0' }).__RUNS_ON_MACOS__, 'macos-15');
    assert.equal(workflowValues(configOf({ macos: ['self-hosted', 'macOS'] }), { ref: 'v0' }).__RUNS_ON_MACOS__, '["self-hosted","macOS"]');
    assert.equal(macosRunsOn('my runner: x'), '"my runner: x"');
    assert.equal(macosRunsOn('a\nb: c'), '"a\\nb: c"');
    assert.equal(macosRunner({}), 'macos-15');
  });

  test('schema: a label or a non-empty list is valid; an empty value, an empty list, a number and an unknown runners key are refused', () => {
    const ok = (macos) => parseProjectConfig({ ...base(), runners: { macos } }, loadSchema());
    ok('macos-15'); ok(['self-hosted', 'macOS']);
    for (const bad of ['', [], [''], 15, { a: 1 }]) assert.throws(() => ok(bad), undefined, JSON.stringify(bad));
    assert.throws(() => parseProjectConfig({ ...base(), runners: { macoss: 'x' } }, loadSchema()));
  });

  test('isHostedMacos: GitHub-hosted macOS labels are hosted; self-hosted and mixed lists are not', () => {
    for (const v of ['macos-15', 'macos-26', ['macos-15-intel']]) assert.ok(isHostedMacos(v), JSON.stringify(v));
    for (const v of [['self-hosted', 'macOS'], 'my-mac', ['macos-15', 'self-hosted'], [], undefined]) assert.ok(!isHostedMacos(v), JSON.stringify(v));
  });
});
