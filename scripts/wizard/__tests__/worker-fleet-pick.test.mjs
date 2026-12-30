// T35j (#1149): the shared queue of several projects — who is next. The table is part 3 of the proposal in #490. No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PROJECTS, OVERDUE_MS, pick } from '../../../worker/src/fleet-pick.mjs';

const NOW = Date.UTC(2026, 11, 26, 12, 0, 0);
const H = 3600 * 1000;
const [A, B, C] = [1, 2, 3];
/** `n` tasks of a project, ids 1..n, the first one waits the longest (all under 24 hours). */
const tasks = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, queuedAt: NOW - (n - i) * H }));
const project = (id, over = {}) => ({ id, order: id, cap: 1, starting: 0, running: 0, fixing: 0, waiting: [], ...over });
const abc = (a, b, c) => [project(A, { cap: 4, waiting: tasks(a) }), project(B, { waiting: tasks(b) }), project(C, { waiting: tasks(c) })];
const run = (projects, limit = 5) => pick({ now: NOW, limit, projects });
const names = ({ start, error }) => { assert.equal(error, null); return start.map((s) => `${s.project}/${s.task}`); };

describe('the table of the proposal (limit 5, caps 4 / 1 / 1)', () => {
  test('6 / 2 / 3 starts 4 / 1 / 0', () => assert.deepEqual(names(run(abc(6, 2, 3))), ['1/1', '1/2', '1/3', '1/4', '2/1']));
  test('0 / 2 / 3 starts 0 / 1 / 1', () => assert.deepEqual(names(run(abc(0, 2, 3))), ['2/1', '3/1']));
  test('6 / 2 / 3 with a task of C waiting 25 hours starts 4 / 0 / 1, C first', () => {
    const projects = abc(6, 2, 3);
    projects[2].waiting[1].queuedAt = NOW - 25 * H;
    assert.deepEqual(names(run(projects)), ['3/2', '1/1', '1/2', '1/3', '1/4']);
  });
  test('0 / 0 / 0 starts nothing', () => assert.deepEqual(run(abc(0, 0, 0)), { start: [], error: null }));
});

describe('rules', () => {
  test('overdue: longer than 24 hours only, the oldest first across projects', () => {
    const at = (ms) => [{ id: 7, queuedAt: NOW - ms }];
    assert.deepEqual(names(run([project(A, { waiting: at(H) }), project(B, { waiting: at(OVERDUE_MS) })], 1)), ['1/7'], 'exactly 24 hours is not overdue');
    assert.deepEqual(names(run([project(A, { waiting: at(H) }), project(B, { waiting: at(OVERDUE_MS + 1) })], 1)), ['2/7']);
    assert.deepEqual(names(run([project(A, { waiting: at(25 * H) }), project(B, { waiting: at(30 * H) })])), ['2/7', '1/7']);
  });
  test('overdue tasks do not break the cap of their project and do not block the others', () => {
    const old = [1, 2, 3].map((id) => ({ id, queuedAt: NOW - (40 - id) * H }));
    assert.deepEqual(names(run([project(A, { waiting: tasks(1) }), project(B, { cap: 2, waiting: old })])), ['2/1', '2/2', '1/1']);
    assert.deepEqual(names(run([project(A, { waiting: tasks(1) }), project(B, { running: 1, waiting: old })])), ['1/1']);
  });
  for (const key of ['starting', 'running', 'fixing']) {
    test(`${key} takes a place in the limit and in the cap`, () => {
      assert.deepEqual(names(run([project(A, { cap: 3, [key]: 2, waiting: tasks(3) })])), ['1/1'], 'cap');
      assert.deepEqual(names(run([project(A, { cap: 9, [key]: 2 }), project(B, { cap: 9, waiting: tasks(5) })], 3)), ['2/1'], 'limit');
    });
  }
  test('more work in progress than places: nothing starts', () => assert.deepEqual(names(run([project(A, { cap: 9, running: 4, waiting: tasks(2) })], 3)), []));
  test('limit 0 and cap 0 are valid and start nothing', () => {
    assert.deepEqual(names(run(abc(6, 2, 3), 0)), []);
    assert.deepEqual(names(run([project(A, { cap: 0, waiting: tasks(2) }), project(B, { waiting: tasks(1) })])), ['2/1']);
  });
  test('the order number decides, not the position in the list', () => {
    assert.deepEqual(names(run([project(A, { order: 2, waiting: tasks(1) }), project(B, { order: 1, waiting: tasks(1) })])), ['2/1', '1/1']);
  });
  test('the same waiting time (and the same order) gives the same result for any order of the input', () => {
    for (const age of [H, 30 * H]) {
      const same = [3, 1, 2].map((id) => ({ id, queuedAt: NOW - age }));
      const list = [B, A].map((id) => project(id, { order: 1, cap: 2, waiting: same }));
      const flipped = [...list].reverse().map((p) => ({ ...p, waiting: [...p.waiting].reverse() }));
      assert.deepEqual(names(run(list)), ['1/1', '1/2', '2/1', '2/2']);
      assert.deepEqual(names(run(flipped)), ['1/1', '1/2', '2/1', '2/2']);
    }
  });
  test('the input is not changed', () => {
    const freeze = (v) => { if (v && typeof v === 'object') { Object.values(v).forEach(freeze); Object.freeze(v); } return v; };
    const input = { now: NOW, limit: 5, projects: [project(B, { waiting: tasks(3).reverse() }), project(A, { cap: 4, waiting: tasks(6).reverse() })] };
    const before = structuredClone(input);
    assert.equal(pick(freeze(input)).start.length, 5);
    assert.deepEqual(input, before);
  });
});

describe('a wrong input starts nothing and says why', () => {
  const good = (over = {}) => [project(A, { cap: 4, waiting: tasks(2) }), project(B, { waiting: tasks(1), ...over })];
  const cases = [
    ['no input', undefined, /now/],
    ['time missing', { limit: 5, projects: good() }, /now/],
    ['negative limit', { now: NOW, limit: -1, projects: good() }, /limit/],
    ['limit is not whole', { now: NOW, limit: 1.5, projects: good() }, /limit/],
    ['projects missing', { now: NOW, limit: 5 }, /projects/],
    ['empty project', { now: NOW, limit: 5, projects: [null] }, /position 1: id/],
    ['same project twice', { now: NOW, limit: 5, projects: good({ id: A }) }, /position 2: the same project twice/],
    ['order missing', { now: NOW, limit: 5, projects: good({ order: undefined }) }, /order/],
    ...['cap', 'starting', 'running', 'fixing'].flatMap((key) => [-1, undefined, '1'].map((v) => [`${key} ${v} (${typeof v})`, { now: NOW, limit: 5, projects: good({ [key]: v }) }, new RegExp(`position 2: ${key} `)])),
    ['waiting missing', { now: NOW, limit: 5, projects: good({ waiting: undefined }) }, /waiting/],
    ['task without a time', { now: NOW, limit: 5, projects: good({ waiting: [{ id: 1 }] }) }, /position 2, task at position 1: queuedAt/],
    ['task without an id', { now: NOW, limit: 5, projects: good({ waiting: [{ queuedAt: NOW }] }) }, /task at position 1: id/],
    ['same task twice', { now: NOW, limit: 5, projects: good({ waiting: [...tasks(1), ...tasks(1)] }) }, /task at position 2: the same task twice/],
    ['too many projects', { now: NOW, limit: 5, projects: Array.from({ length: MAX_PROJECTS + 1 }, (_, i) => project(i + 1, { waiting: tasks(1) })) }, /more than 10 projects/],
  ];
  for (const [name, input, why] of cases) {
    test(name, () => { const out = pick(input); assert.deepEqual(out.start, []); assert.match(out.error, why); });
  }
  test(`${MAX_PROJECTS} projects and the same issue number in two projects are fine`, () => {
    const projects = Array.from({ length: MAX_PROJECTS }, (_, i) => project(i + 1, { waiting: tasks(1) }));
    assert.equal(names(run(projects, 20)).length, MAX_PROJECTS);
  });
});

test('500 random inputs: no cap is ever exceeded, no place is wasted, no task starts twice', () => {
  let seed = 1149; // fixed, so a failure can be repeated
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  for (let round = 0; round < 500; round += 1) {
    const limit = rnd(9);
    const projects = Array.from({ length: rnd(MAX_PROJECTS + 1) }, (_, i) => project(i + 1, {
      order: rnd(4), cap: rnd(5), starting: rnd(2), running: rnd(2), fixing: rnd(2),
      waiting: Array.from({ length: rnd(6) }, (__, j) => ({ id: j + 1, queuedAt: NOW - rnd(48) * H })),
    }));
    const started = names(run(projects, limit));
    const at = `round ${round}`;
    assert.equal(new Set(started).size, started.length, at);
    const busy = (p) => p.starting + p.running + p.fixing;
    const free = Math.max(0, limit - projects.reduce((s, p) => s + busy(p), 0));
    let possible = 0;
    for (const p of projects) {
      const room = Math.max(0, p.cap - busy(p));
      assert.ok(started.filter((s) => s.startsWith(`${p.id}/`)).length <= room, `${at}: cap of project ${p.id}`);
      possible += Math.min(room, p.waiting.length);
    }
    assert.equal(started.length, Math.min(free, possible), `${at}: places`);
  }
});
