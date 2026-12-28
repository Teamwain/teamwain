// T6c: the scheduled Dispatcher tick (teamwain-dispatch-tick.yml + templates/workflows/dispatch-tick.yml): the safety rules are pinned as text, like the other workflow tests (no YAML parser).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ACTIONS_SECRETS, ACTIONS_TEMP } from '#core/dispatch/actions-config.mjs';
import { CACHE_PREFIX } from '#core/dispatch/actions-state.mjs';
import { TASKS } from '../run-task.mjs';
import { TEMPLATE_DIR, WF_DIR, read, stripComments } from './wf-helpers.mjs';

const wf = read(join(WF_DIR, 'teamwain-lib-dispatch-tick.yml'));
const code = stripComments(wf);
const tpl = read(join(TEMPLATE_DIR, 'dispatch-tick.yml'));
const tplCode = stripComments(tpl);
/** the steps of the single job as { name, text } (indent 6 `- ` starts a step) */
const steps = () => code.split('\n').slice(code.split('\n').findIndex((l) => /^ {4}steps:/.test(l)) + 1).join('\n').split(/\n(?= {6}- )/).map((t) => ({ name: /name: (.+)/.exec(t)?.[1] ?? t.split('\n')[0].trim(), text: t }));
const at = (re) => steps().findIndex((s) => re.test(s.name));

describe('reusable workflow', () => {
  test('one job, workflow_call only, no permissions at the top, no PR trigger, no secrets: inherit', () => {
    assert.match(code, /^on:\n {2}workflow_call:/m);
    assert.doesNotMatch(code, /pull_request|push:|schedule:/);
    assert.doesNotMatch(code, /^permissions:/m, 'T71e2: the library job inherits the caller grant (no top-level block)');
    assert.doesNotMatch(code, /secrets:\s*inherit/);
    assert.equal([...code.matchAll(/^ {2}([a-z-]+):\s*$/gm)].map((m) => m[1]).filter((n) => !['workflow_call'].includes(n)).includes('tick'), true);
  });
  const grantOf = (text) => Object.fromEntries([...text.match(/\n {4}permissions:\n((?: {6}[a-z-]+: (?:read|write)\n)+)/)[1].matchAll(/ {6}([a-z-]+): (read|write)/g)].map((m) => [m[1], m[2]]));
  const BASE = { contents: 'read', issues: 'write', 'pull-requests': 'read', statuses: 'read', checks: 'read', actions: 'read' };
  test('T71e2: the library job has NO permissions block (it inherits the caller job grant, never more); the new caller grants the reads, `issues: write` and `id-token: write`', () => {
    assert.doesNotMatch(code, /^ {4}permissions:/m);
    assert.doesNotMatch(code, /id-token/, 'the library never asks for it itself');
    assert.deepEqual(grantOf(tplCode), { ...BASE, 'id-token': 'write' });
  });
  test('T71e2 backward compatibility: a caller rendered BEFORE T71e2 (fixture, no id-token) + the new library = effective permissions within the old grant', () => {
    const old = stripComments(read(join(import.meta.dirname, 'fixtures', 'dispatch-tick.before-t71e2.yml')));
    assert.deepEqual(grantOf(old), BASE);
    assert.doesNotMatch(old, /id-token/);
    // the library has no block of its own, so the effective job permissions ARE the caller grant: a subset of itself, `id-token` is not requested
    assert.doesNotMatch(code, /^ {4}permissions:|^permissions:/m);
  });
  test('guard: only schedule / workflow_dispatch of the repository, only from the default branch; hosted runner; the environment is an input', () => {
    assert.match(code, /if: \$\{\{ \(github\.event_name == 'schedule' \|\| github\.event_name == 'workflow_dispatch'\) && github\.repository == inputs\.repo && github\.event\.repository\.full_name == github\.repository && github\.event\.repository\.fork == false && github\.ref == format\('refs\/heads\/\{0\}', inputs\.default-branch\) \}\}/);
    assert.match(code, /runs-on: \$\{\{ fromJSON\(inputs\.runs-on-hosted\) \}\}/);
    assert.match(code, /environment: \$\{\{ inputs\.dispatch-environment \}\}/);
  });
  test('the checkout is the default branch without credentials (no PR code runs)', () => {
    const co = steps()[0].text;
    assert.match(co, /actions\/checkout@[0-9a-f]{40}/);
    assert.match(co, /ref: \$\{\{ inputs\.default-branch \}\}/);
    assert.match(co, /persist-credentials: false/);
  });
  test('secrets are read only by the prepare step (the tick gets them through its own environment)', () => {
    const holders = steps().filter((s) => /secrets\./.test(s.text)).map((s) => s.name);
    assert.deepEqual(holders, ['Prepare (mode of this run, files of the run)']);
    const names = [...code.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(names)].sort(), Object.values(ACTIONS_SECRETS).sort());
    assert.doesNotMatch(steps()[at(/^Tick$/)].text, /env:|secrets\./);
  });
  test('order: restore -> prepare -> save pre -> tick -> finish -> save post', () => {
    const order = ['Restore the state', 'Prepare', 'Save the state \\(pre\\)', '^Tick$', 'Finish', 'Save the state \\(post\\)'].map((r) => at(new RegExp(r)));
    assert.ok(order.every((i) => i >= 0), order.join());
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
  });
  test('the state: one prefix, restore-keys = prefix, unique pre / post keys per run and attempt, the cache path is the directory the script uses', () => {
    assert.match(code, new RegExp(`restore-keys: ${CACHE_PREFIX}\\n`));
    const keys = [...code.matchAll(/^ {10}key: (.+)$/gm)].map((m) => m[1]);
    assert.equal(keys.length, 3);
    for (const k of keys) assert.ok(k.startsWith(CACHE_PREFIX), k);
    assert.deepEqual(keys.slice(1).map((k) => /-(1pre|2post)$/.exec(k)?.[1]), ['1pre', '2post']);
    for (const k of keys.slice(1)) assert.match(k, /github\.run_id \}\}-\$\{\{ github\.run_attempt/);
    for (const p of code.matchAll(/^ {10}path: (.+)$/gm)) assert.equal(p[1], `\${{ runner.temp }}/${ACTIONS_TEMP.stateDir}`);
  });
  test('finish and the post save run even after a failed / cancelled tick, but only when prepare / finish succeeded', () => {
    assert.match(steps()[at(/^Finish/)].text, /if: \$\{\{ always\(\) && steps\.prepare\.outcome == 'success' \}\}/);
    assert.match(steps()[at(/Save the state \(post\)/)].text, /if: \$\{\{ always\(\) && steps\.finish\.outcome == 'success' \}\}/);
    assert.doesNotMatch(steps()[at(/Save the state \(pre\)/)].text, /always\(\)/);
  });
  test('the tick step times out before the job does (the save still runs); every step uses the allow-listed task', () => {
    const job = Number(/^ {4}timeout-minutes: (\d+)/m.exec(code)[1]);
    const tick = Number(/timeout-minutes: (\d+)/.exec(steps()[at(/^Tick$/)].text)[1]);
    assert.ok(tick + 5 <= job, `${tick} vs ${job}`);
    assert.equal(TASKS['dispatch-actions'], 'scripts/workflows/dispatch-actions.mjs');
    assert.deepEqual([...code.matchAll(/task: (.+)\n\s+args: (.+)/g)].map((m) => `${m[1]} ${m[2]}`), ['dispatch-actions prepare', 'dispatch-actions tick', 'dispatch-actions finish']);
  });
  test('every third-party action is pinned to a full SHA', () => {
    for (const u of code.matchAll(/(?<![\w-])uses: (\S+)/g)) assert.ok(/^teamwain\/teamwain\//.test(u[1]) || /@[0-9a-f]{40}$/.test(u[1]), u[1]);
  });
});

describe('caller template', () => {
  test('schedule from the placeholder, one tick at a time, never cancelled, the guard input defaults to false', () => {
    assert.match(tplCode, /schedule:\n\s+- cron: '__DISPATCH_CRON__'/);
    assert.match(tplCode, /concurrency:\n {2}group: dispatch-tick\n {2}cancel-in-progress: false/);
    assert.match(tplCode, /confirm_state:[\s\S]*?default: false/);
    assert.match(tplCode, /confirm-state: \$\{\{ format\('\{0\}', github\.event_name == 'workflow_dispatch' && inputs\.confirm_state \|\| 'false'\) \}\}/);
    assert.match(tplCode, /dispatch-environment: '__DISPATCH_ENVIRONMENT__'/);
  });
  test('the secrets are mapped by their own names', () => {
    for (const n of Object.values(ACTIONS_SECRETS)) assert.match(tplCode, new RegExp(`${n}: \\$\\{\\{ secrets\\.${n} \\}\\}`));
  });
});
