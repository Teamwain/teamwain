// Wizard backend (T35l, #1170): the shared queue when a part of the group cannot be read, Cloudflare refuses a write, or tasks nobody can start stand in front. No network, no AI.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { NOW, HOUR, at, body, task, names, fleet, waiting } from './worker-fleet-harness.mjs';
import { FLEET_CALLS, GROUP_PREFIX, LOST_MAX, PICK_UP_MS, PROBE_MS, STUCK_MS } from '../../../worker/src/fleet.mjs';
import { stateOf } from '../../../worker/src/fleet-task.mjs';

const QUARTER = 15 * 60_000, LATE = PICK_UP_MS.event + 1;
const startsIn = (f, name = '') => f.gh.writes().filter((c) => c.path.includes(name) && c.body.labels?.includes('prompt:pripraveno')).length;

describe('a project GitHub does not show', () => {
  const pair = () => fleet([{ id: 1, tasks: waiting(1) }, { id: 2, tasks: waiting(1) }], { limit: 1 });
  test('what we started there takes a place only as long as a dead session would', async () => {
    const f = pair();
    await f.run();
    f.repos[1].status = 451;
    await f.run(NOW + STUCK_MS);
    assert.equal(f.state(2, 1), 'waiting');
    await f.run(NOW + STUCK_MS + 1);
    assert.equal(f.state(2, 1), 'ready');
    assert.equal(f.memory().started['1#1'], undefined, 'and it is forgotten');
  });
  test('what the AI has taken there counts too', async () => {
    const f = pair();
    await f.run();
    f.repos[1].tasks[0].labels = [{ name: 'prompt' }, { name: 'prompt:bezi' }];
    await f.run(NOW + 60_000);
    f.repos[1].status = 403;
    await f.run(NOW + 2 * 60_000);
    assert.equal(f.state(2, 1), 'waiting');
    await f.run(NOW + 60_000 + STUCK_MS + 1);
    assert.equal(f.state(2, 1), 'ready');
  });
  test('a repair there counts too; a project that left the group does not', async () => {
    const f = fleet([{ id: 1, tasks: [], pulls: [task(50, 'fixing', { labels: [{ name: 'needs-fix' }], pull_request: {} })] }, { id: 2, tasks: waiting(1) }], { limit: 1 });
    await f.run();
    f.repos[1].status = 403;
    await f.run(NOW + 60_000);
    assert.equal(f.state(2, 1), 'waiting');
    f.kv.store.set(`${GROUP_PREFIX}77`, JSON.stringify({ v: 1, limit: 1, pickUp: 'event', projects: [{ id: 2, order: 1, cap: 1 }] }));
    await f.run(NOW + 2 * 60_000);
    assert.deepEqual([f.state(2, 1), Object.keys(f.memory().held)], ['ready', ['2']]);
  });
  test('its refused tasks stay set aside, nobody asks about them again when it comes back', async () => {
    const f = fleet([{ id: 1, tasks: [task(1, 'waiting', { user: { login: 'cizi' }, author_association: 'NONE' })] }]);
    await f.run();
    f.repos[1].status = 403;
    await f.run(NOW + QUARTER);
    delete f.repos[1].status;
    await f.run(NOW + 2 * QUARTER);
    assert.equal(f.gh.calls.filter((c) => c.path.endsWith('/permission')).length, 1);
  });
});

describe('an AI that takes nothing', () => {
  test('one project with its AI switched off, however many times it is tried, does not slow the others down', async () => {
    const f = fleet([{ id: 1, cap: 4, tasks: waiting(4) }, { id: 2, tasks: [] }]);
    let now = NOW;
    for (let i = 0; i < 40 && !(f.memory().lost?.group >= LOST_MAX.group && f.memory().last.group === now - LATE); i++) { await f.run(now); now += LATE; }
    assert.equal(f.memory().last.group, now - LATE, 'it was tried a moment ago');
    f.repos[2].tasks.push(task(1, 'waiting'));
    await f.run(now);
    assert.equal(f.state(2, 1), 'ready');
  });
  test('in a stopped group the hourly try goes round the projects, so a healthy one gets its turn; a full one is left out', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }, { id: 2, tasks: waiting(1) }, { id: 3, cap: 0, tasks: waiting(1) }, { id: 4, tasks: [] }]);
    let now = NOW;
    for (let i = 0; i < 6; i++) { await f.run(now); now += LATE; }
    assert.ok(f.memory().lost[1] > 0 && f.memory().lost[2] > 0);
    f.repos[4].tasks.push(task(1, 'waiting'));
    for (let i = 0; i < 3 && f.state(4, 1) !== 'ready'; i++) await f.run(now += PROBE_MS);
    assert.equal(f.state(4, 1), 'ready');
    const before = startsIn(f, '/p1/') + startsIn(f, '/p2/');
    f.repos[4].tasks.length = 0;
    for (let i = 0; i < 8; i++) await f.run(now += PROBE_MS);
    const [one, two] = [startsIn(f, '/p1/'), startsIn(f, '/p2/')];
    assert.ok(one + two > before + 4 && Math.abs(one - two) <= 1, `${one} ${two}`);
    assert.equal(startsIn(f, '/p3/'), 0);
  });
});

describe('Cloudflare takes one write of a key in a second', () => {
  test('several starts in one check: no write is refused, the last start is known', async () => {
    const f = fleet([{ id: 1, cap: 3, tasks: waiting(3) }]);
    await f.run();
    assert.deepEqual([f.repos[1].tasks.map(stateOf), f.kv.refused, f.memory().last], [['ready', 'ready', 'ready'], 0, { 1: NOW, group: NOW }]);
  });
  test('the last start is written before the label changes, so the hourly brake works even when the last write fails', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }]);
    f.repos[1].before = (method) => { if (method === 'PUT') { assert.deepEqual(f.memory().last, { 1: NOW, group: NOW }); f.kv.broken = (key) => key === 'fleet:live:77'; } };
    await f.run();
    assert.deepEqual([f.state(1, 1), f.memory().last], ['ready', { 1: NOW, group: NOW }]);
  });
  test('when the memory cannot be written, nothing starts', async () => {
    const f = fleet([{ id: 1, tasks: waiting(2) }]);
    f.kv.broken = (key) => key === 'fleet:live:77';
    await f.run();
    assert.deepEqual([f.gh.writes(), f.out], [[], ['fleet live 77 error Error', 'fleet live 77 what it knows could not be written']]);
  });
  test('what did not start because of it is not taken for started', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }]);
    let writes = 0;
    f.kv.broken = (key) => key === 'fleet:live:77' && writes++ < 2;
    await f.run();
    assert.deepEqual([f.gh.writes(), f.memory().started, f.memory().held], [[], {}, { 1: 0 }]);
  });
  test('one refused write is repeated; a group whose memory cannot be written does not hold the next one', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }]);
    let once = 0;
    f.kv.broken = (key) => key === 'fleet:live:77' && once++ === 0;
    await f.run();
    assert.equal(f.state(1, 1), 'ready');
    const g = fleet([{ id: 1, tasks: waiting(1) }, { id: 2, tasks: waiting(1) }]), one = (id) => JSON.stringify({ v: 1, limit: 1, pickUp: 'event', projects: [{ id, order: 0, cap: 1 }] });
    g.kv.store.clear(); g.kv.store.set(`${GROUP_PREFIX}7`, one(1)); g.kv.store.set(`${GROUP_PREFIX}8`, one(2));
    g.kv.broken = (key) => key === 'fleet:live:7';
    await g.run();
    assert.deepEqual([g.state(1, 1), g.state(2, 1), g.kv.store.get('fleet:cursor')], ['waiting', 'ready', '8']);
  });
});

describe('tasks nobody can start', () => {
  test('ten projects with forty of them, behind a dependency the list does not show: the healthy one gets its turn within a day', async () => {
    const bad = (i) => task(i + 1, 'waiting', { body: body({ depends: '#900', touches: `x/${i}.js` }) });
    const f = fleet(Array.from({ length: 10 }, (_, p) => ({ id: p + 1, tasks: p < 4 ? Array.from({ length: 10 }, (_, i) => bad(i)) : p === 9 ? waiting(1) : [] })));
    let n = 0;
    while (n < 96 && f.state(10, 1) !== 'ready') { await f.run(NOW + n * QUARTER); n += 1; }
    assert.equal(f.state(10, 1), 'ready', `${n} checks`);
  });
  test('each time it is refused it waits twice as long, at most a day; a change of its text lets it go at once', async () => {
    const f = fleet([{ id: 1, tasks: [task(6, 'waiting', { body: body({ depends: '#900' }) })] }]), asked = () => f.gh.calls.filter((c) => c.path.endsWith('/issues/900')).length;
    let now = NOW;
    await f.run(now);
    for (const hours of [1, 2, 4, 8, 16, 24, 24]) {
      const before = asked();
      await f.run(now + hours * HOUR - 1);
      assert.equal(asked(), before, `${hours} hours`);
      await f.run(now += hours * HOUR);
      assert.equal(asked(), before + 1, `${hours} hours`);
    }
    Object.assign(f.repos[1].tasks[0], { body: body(), updated_at: at(now + 1) });
    await f.run(now + 60_000);
    assert.equal(f.state(1, 6), 'ready');
    assert.deepEqual([f.memory().aside, f.memory().tries, f.memory().edited], [{}, {}, {}]);
  });
  test('a task that has gone is forgotten', async () => {
    const f = fleet([{ id: 1, tasks: [task(1, 'waiting', { user: { login: 'cizi' }, author_association: 'NONE' }), task(2, 'waiting')], cap: 0 }, { id: 2, tasks: [task(3, 'waiting', { user: { login: 'cizi' }, author_association: 'NONE' })] }]);
    await f.run();
    assert.deepEqual([Object.keys(f.memory().seen), Object.keys(f.memory().aside)], [['1#1', '1#2', '2#3'], ['2#3']]);
    f.repos[1].tasks.shift(); f.repos[2].tasks.length = 0;
    await f.run(NOW + 60_000);
    assert.deepEqual(['seen', 'aside', 'tries', 'edited'].map((k) => Object.keys(f.memory()[k])), [['1#2'], [], [], []]);
  });
});

describe('work in progress', () => {
  test('GitHub refuses the label: the place is free for the next project and the task is set aside', async () => {
    const f = fleet([{ id: 1, refuses: true, tasks: waiting(1) }, { id: 2, tasks: waiting(1) }], { limit: 1 });
    await f.run();
    assert.deepEqual([f.state(2, 1), Object.keys(f.memory().started), Object.keys(f.memory().aside)], ['ready', ['2#1'], ['1#1']]);
  });
  test('the next task is compared with the newest text of the one that has just started, and a collision costs no call', async () => {
    const f = fleet([{ id: 1, cap: 3, tasks: [task(5, 'waiting', { body: body({ touches: 'src/a.js' }) }), task(6, 'waiting', { body: body({ touches: 'src/b.js' }) })] }]);
    f.repos[1].before = (method, more, t) => { if (method === 'GET' && !more && t.number === 5) f.repos[1].tasks[0] = Object.assign(t, { body: body({ touches: 'src/b.js' }) }); };
    await f.run();
    assert.deepEqual([f.state(1, 5), f.state(1, 6), f.gh.calls.some((c) => c.path.endsWith('/issues/6'))], ['ready', 'waiting', false]);
  });
  test('a task that waits for a person, or is blocked, holds its files but takes no place', async () => {
    for (const more of ['teamwain:ceka-na-info', 'prompt:blokovano']) for (const [touches, state] of [['src/a.js', 'waiting'], ['src/b.js', 'ready']]) {
      const f = fleet([{ id: 1, tasks: [task(5, 'running', { labels: ['prompt', 'prompt:bezi', more].map((name) => ({ name })), body: body({ touches: 'src/a.js' }) }), task(6, 'waiting', { body: body({ touches }) })] }], { limit: 1 });
      await f.run();
      assert.equal(f.state(1, 6), state, `${more} ${touches}`);
    }
  });
  test('one that waits for its turn and for a person holds nothing and does not start', async () => {
    const f = fleet([{ id: 1, tasks: [task(5, 'waiting', { labels: ['prompt', 'prompt:ve-fronte', 'teamwain:ceka-na-info'].map((name) => ({ name })), body: body({ touches: 'src/a.js' }) }), task(6, 'waiting', { body: body({ touches: 'src/a.js' }) })] }]);
    await f.run();
    assert.deepEqual([f.state(1, 6), names(f.repos[1].tasks[0])], ['ready', ['prompt', 'prompt:ve-fronte', 'teamwain:ceka-na-info']]);
  });
  test('taken by the AI between the list and the second look: it has its place already now', async () => {
    const f = fleet([{ id: 1, cap: 2, tasks: waiting(2) }], { limit: 1 });
    await f.run();
    f.repos[1].tasks[0].updated_at = at(NOW);
    let looked = false;
    f.repos[1].before = (method, more, t) => { if (method === 'GET' && !more && !looked) { looked = true; Object.assign(t, { labels: [{ name: 'prompt' }, { name: 'prompt:bezi' }], updated_at: at(NOW + HOUR) }); } };
    await f.run(NOW + HOUR);
    assert.deepEqual(f.repos[1].tasks.map(stateOf), ['running', 'waiting']);
  });
  test('more to take back than there are calls: it stops at the limit and the next checks finish it', async () => {
    const f = fleet(Array.from({ length: 10 }, (_, p) => ({ id: p + 1, cap: 3, tasks: waiting(3) })), { limit: 30 });
    f.kv.store.set('fleet:live:77', JSON.stringify({ started: Object.fromEntries(Object.values(f.repos).flatMap((r) => r.tasks.map((t) => [`${r.id}#${t.number}`, NOW]))) }));
    for (const r of Object.values(f.repos)) for (const t of r.tasks) t.labels = [{ name: 'prompt' }, { name: 'prompt:pripraveno' }];
    const lines = [], calls = [];
    for (let i = 1; i <= 3; i++) { const from = f.gh.calls.length; await f.run(NOW + i * HOUR); calls.push(f.gh.calls.length - from); lines.push(...f.out); }
    assert.ok(calls.every((n) => n <= FLEET_CALLS), String(calls));
    assert.equal(calls[0], FLEET_CALLS);
    assert.ok(lines.some((l) => l.includes('error subrequest-budget')), lines.join('\n'));
    assert.ok(Object.values(f.memory().started).every((t) => t > NOW), 'nothing old is left');
  });
});
