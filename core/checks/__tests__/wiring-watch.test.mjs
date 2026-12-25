// T36 (#491): the wiring watch - a mark with a closed issue = alarm, an old mark = stale, an umbrella with all parts closed = proposal; the desk card; nothing is written.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MARK_TAG } from '../wiring-guard.mjs';
import { evaluateWiring, tableRefs, watchWiring } from '../wiring-watch.mjs';
import { buildWaiting, waitingProblems } from '../../ui/waiting.mjs';

const open = (n, labels = ['prompt', 'prompt:navrh']) => ({ number: n, state: 'open', labels: labels.map((name) => ({ name })) });
const closed = (n) => ({ number: n, state: 'closed', labels: [{ name: 'prompt' }] });
const marks = [{ file: 'core/a.mjs', line: 1, issue: 10 }, { file: 'core/b.mjs', line: 1, issue: 11 }, { file: 'core/c.mjs', line: 1, issue: 12 }];

describe('evaluateWiring', () => {
  test('MUTATION: a mark with a closed / missing / unlabelled issue is an alarm', () => {
    const issues = new Map([[10, closed(10)], [11, null], [12, open(12, ['bug'])]]);
    assert.deepEqual(evaluateWiring({ marks, issues }).alarms, [10, 11, 12]);
    assert.deepEqual(evaluateWiring({ marks, issues: new Map([[10, open(10)], [11, open(11)], [12, open(12)]]) }).alarms, []);
  });
  test('a mark older than 14 days is stale, a younger one or an unknown age is not', () => {
    const issues = new Map([[10, open(10)], [11, open(11)], [12, open(12)]]);
    const ages = new Map([['core/a.mjs:1', 14], ['core/b.mjs:1', 13], ['core/c.mjs:1', null]]);
    assert.deepEqual(evaluateWiring({ marks, issues, ages }).stale, [10]);
  });
  test('an umbrella whose referenced issues are all closed is proposed; one open part, or one part only, is not', () => {
    const body = '| ID | issue |\n|---|---|\n| A | #20 |\n| B | #21 |\n';
    const u = [{ number: 5, body }];
    const issues = (a, b) => new Map([[20, a], [21, b]]);
    assert.deepEqual(evaluateWiring({ marks: [], issues: issues(closed(20), closed(21)), umbrellas: u }).umbrellas, [5]);
    assert.deepEqual(evaluateWiring({ marks: [], issues: issues(closed(20), open(21)), umbrellas: u }).umbrellas, []);
    assert.deepEqual(evaluateWiring({ marks: [], issues: issues(closed(20), null), umbrellas: u }).umbrellas, []);
    assert.deepEqual(evaluateWiring({ marks: [], issues: new Map([[20, closed(20)]]), umbrellas: [{ number: 5, body: '| A | #20 |' }] }).umbrellas, []);
  });
  test('tableRefs reads table rows only and drops the issue itself', () => {
    assert.deepEqual(tableRefs('see #99\n| a | #5 #6 |\n| b | #5 |\n| c | #1 |', 1), [5, 6]);
  });
});

describe('watchWiring + the desk card', () => {
  const root = mkdtempSync(join(tmpdir(), 'wwatch-'));
  const g = (...a) => execFileSync('git', ['-C', root, ...a], { stdio: 'ignore' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false');
  execFileSync('mkdir', ['-p', join(root, 'core')]);
  writeFileSync(join(root, 'core', 'a.mjs'), `// ${MARK_TAG}(#10): later\n`);
  g('add', '-A'); g('commit', '-q', '-m', 'x', '--date', '2020-01-01T00:00:00Z');
  const calls = [];
  const api = async (method, path) => {
    calls.push(`${method} ${path}`);
    if (path.includes('labels=teamwain')) return [{ number: 3, html_url: 'https://github.com/o/r/issues/3' }];
    if (path.endsWith('/issues/10')) return closed(10);
    if (path.includes('state=open&labels=prompt')) return [];
    throw new Error('unexpected');
  };
  test('the alarm reaches the card next to the issues waiting for answers; only GET calls; the document stays valid', async () => {
    const w = await watchWiring({ root, api, repo: 'o/r' });
    assert.deepEqual(w.alarms, [10]);
    const card = await buildWaiting({ api, repo: 'o/r', root });
    assert.deepEqual(card.items.map((i) => i.number), [3, 10]);
    assert.deepEqual(waitingProblems({ waiting: card }), []);
    assert.ok(calls.every((c) => c.startsWith('GET ')));
  });
  test('without a root there is no wiring part; an unreadable GitHub gives no card', async () => {
    assert.deepEqual((await buildWaiting({ api, repo: 'o/r' })).items.map((i) => i.number), [3]);
    assert.equal(await buildWaiting({ api: async () => { throw new Error('x'); }, repo: 'o/r', root: tmpdir() }), null);
  });
});
