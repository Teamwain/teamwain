// T36b (#502): the daily wiring watch in the Dispatcher tick - once per UTC day, reads only, one umbrella comment, a failure is a line (never a crashed tick).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UMBRELLA_MARK } from '../../checks/wiring-watch.mjs';
import { wiringWatchDaily } from '../bin/wiring-watch.mjs';

const REPO = 'o/r';
const issue = (n, state, labels = ['prompt', 'prompt:navrh'], body = '') => ({ number: n, state, body, labels: labels.map((name) => ({ name })) });

/** A git tree with one mark `NOT-WIRED(#N)` (N = the issue under test). */
function tree(n) {
  const root = mkdtempSync(join(tmpdir(), 'ww-daily-'));
  const g = (...a) => execFileSync('git', ['-C', root, ...a], { stdio: 'ignore' });
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  mkdirSync(join(root, 'core'));
  writeFileSync(join(root, 'core', 'a.mjs'), `// NOT-WIRED(#${n}): later\nexport const a = 1;\n`);
  g('add', '.'); g('commit', '-q', '-m', 'x');
  return root;
}
/** Fake GitHub: `issues` by number, `open` = the list of open prompt issues, `comments` by number; records every call. */
function fakeApi({ issues, open = [], comments = {} }) {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push({ method, path, body });
    const m = path.match(/\/issues\/(\d+)\/comments/);
    if (m && method === 'POST') return {};
    if (m) return comments[m[1]] ?? [];
    if (path.includes('/issues?state=open')) return open;
    return issues[Number(path.match(/\/issues\/(\d+)/)[1])] ?? { message: 'Not Found' };
  };
  return { api, calls };
}
const now = new Date('2026-12-17T08:00:00Z');
const umbrella = issue(5, 'open', ['prompt'], '| A | #20 |\n| B | #21 |\n');
const parts = { 20: issue(20, 'closed'), 21: issue(21, 'closed') };

describe('wiringWatchDaily', () => {
  test('runs once per UTC day: the same day = no GitHub call, the next day runs again', async () => {
    const root = tree(10); const { api, calls } = fakeApi({ issues: { 10: issue(10, 'open') } });
    const first = await wiringWatchDaily({ root, api, repo: REPO, now });
    assert.equal(first.ran, true); assert.equal(first.state.day, '2026-12-17');
    const n = calls.length; assert.ok(n > 0);
    const same = await wiringWatchDaily({ root, api, repo: REPO, now: new Date('2026-12-17T23:59:00Z'), prev: first.state });
    assert.equal(same.ran, false); assert.equal(calls.length, n);
    assert.equal((await wiringWatchDaily({ root, api, repo: REPO, now: new Date('2026-12-18T00:01:00Z'), prev: first.state })).ran, true);
  });
  test('MUTATION: a mark with a closed issue is reported (alarm line); a healthy tree is silent', async () => {
    const bad = await wiringWatchDaily({ root: tree(10), ...fakeApi({ issues: { 10: issue(10, 'closed') } }), repo: REPO, now });
    assert.equal(bad.lines.length, 1); assert.match(bad.lines[0], /^🔴 .*#10/); assert.equal(bad.state.alarms, 1);
    const ok = await wiringWatchDaily({ root: tree(10), ...fakeApi({ issues: { 10: issue(10, 'open') } }), repo: REPO, now });
    assert.deepEqual(ok.lines, []);
  });
  test('comment=false only reads; comment=true writes ONE comment per finished umbrella and never a second', async () => {
    const mk = (comments) => fakeApi({ issues: { 10: issue(10, 'open'), ...parts }, open: [umbrella], comments });
    const dry = mk({}); const r0 = await wiringWatchDaily({ root: tree(10), api: dry.api, repo: REPO, now });
    assert.deepEqual(r0.state.umbrellas, 1); assert.ok(r0.lines[0].startsWith('🟢 #5'));
    assert.equal(dry.calls.filter((c) => c.method !== 'GET').length, 0);
    const live = mk({}); await wiringWatchDaily({ root: tree(10), api: live.api, repo: REPO, now, comment: true });
    const posts = live.calls.filter((c) => c.method === 'POST'); assert.equal(posts.length, 1);
    assert.ok(posts[0].body.body.startsWith(UMBRELLA_MARK));
    const again = mk({ 5: [{ body: UMBRELLA_MARK }] }); await wiringWatchDaily({ root: tree(10), api: again.api, repo: REPO, now, comment: true });
    assert.equal(again.calls.filter((c) => c.method === 'POST').length, 0);
  });
  test('a failed comment does not throw: a line, the day stays open (prev kept) so the next tick retries', async () => {
    const prev = { day: '2026-12-16', alarms: 0, stale: 0, umbrellas: 0 };
    const f = fakeApi({ issues: { 10: issue(10, 'open'), ...parts }, open: [umbrella] });
    const api = async (m, p, b) => { if (m === 'POST') throw new Error('HTTP 403'); return f.api(m, p, b); };
    const r = await wiringWatchDaily({ root: tree(10), api, repo: REPO, now, comment: true, prev });
    assert.equal(r.ran, false); assert.deepEqual(r.state, prev);
    assert.match(r.lines[0], /^wiring-watch: .*HTTP 403.*retry/);
  });
  test('no git tree = no marks = nothing to report (not an error)', async () => {
    const r = await wiringWatchDaily({ root: '/nonexistent-root-xyz', api: async () => ({}), repo: REPO, now });
    assert.equal(r.ran, true); assert.deepEqual(r.lines, []);
  });
});
