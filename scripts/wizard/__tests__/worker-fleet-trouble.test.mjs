// Wizard backend (T35l, #1170): the shared queue when something goes wrong: starts nobody picks up, tasks that cannot start, projects that cannot be read. No network, no AI.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { NOW, HOUR, SECRET, at, body, task, fleet, waiting } from './worker-fleet-harness.mjs';
import { FLEET_CALLS, GROUP_PREFIX, LOST_MAX, PICK_UP_MS, PROBE_MS } from '../../../worker/src/fleet.mjs';
import { stateOf } from '../../../worker/src/fleet-task.mjs';

describe('many tasks that cannot start', () => {
  const healthy = async (tasks, repo = {}, runs = 12) => {
    const f = fleet([{ id: 1, tasks, ...repo }, { id: 2, tasks: waiting(1) }]);
    let n = 0;
    while (n < runs && f.state(2, 1) !== 'ready') { await f.run(NOW + n * 15 * 60_000); n += 1; }
    assert.equal(f.state(2, 1), 'ready', `${tasks.length} in the way`);
    return { f, n };
  };
  test('a dependency that is still open costs no call', async () => {
    const { f, n } = await healthy([task(500, null), ...Array.from({ length: 60 }, (_, i) => task(i + 1, 'waiting', { body: body({ depends: '#500', touches: `x/${i}.js` }) }))]);
    assert.equal(n, 1);
    assert.ok(!f.gh.calls.some((c) => c.path.startsWith('/repos/firma/p1/issues/')));
  });
  test('tasks of a robot, or behind a closed one that was given up, are set aside, so the healthy one gets its turn; the log says when the calls ran out', async () => {
    const robot = Array.from({ length: 40 }, (_, i) => task(i + 1, 'waiting', { user: { login: 'github-actions[bot]' }, author_association: 'NONE', body: body({ touches: `x/${i}.js` }) }));
    const { f } = await healthy(robot);
    assert.ok(f.gh.calls.filter((c) => c.path.endsWith('/permission')).length <= 40, 'each was asked about once');
    const first = fleet([{ id: 1, tasks: robot.map((t) => ({ ...t })) }]);
    await first.run();
    assert.ok(first.out.some((l) => l.includes('used up')) && first.gh.calls.length <= FLEET_CALLS, first.out.at(-1));
    await healthy(Array.from({ length: 40 }, (_, i) => task(i + 1, 'waiting', { body: body({ depends: '#900', touches: `x/${i}.js` }) })));
  });
  test('a task set aside is looked at again: after an hour when it waited for another one, later when it was refused', async () => {
    const f = fleet([{ id: 1, tasks: [task(3, null, { labels: [] }), task(6, 'waiting', { body: body({ depends: '#3', touches: 'z.js' }) })] }]);
    await f.run();
    Object.assign(f.repos[1].tasks[0], { state: 'closed', state_reason: 'completed' });
    await f.run(NOW + HOUR - 1);
    assert.equal(f.state(1, 6), 'waiting');
    await f.run(NOW + HOUR);
    assert.equal(f.state(1, 6), 'ready');
    const g = fleet([{ id: 1, tasks: [task(1, 'waiting', { user: { login: 'eva' }, author_association: 'NONE' })], permissions: {} }]);
    await g.run();
    g.repos[1].permissions.eva = 'write';
    await g.run(NOW + 5 * HOUR);
    assert.equal(g.state(1, 1), 'waiting');
    await g.run(NOW + 6 * HOUR);
    assert.equal(g.state(1, 1), 'ready');
  });
  test('more than five dependencies are never followed', async () => {
    const f = fleet([{ id: 1, tasks: [task(6, 'waiting', { body: body({ depends: '#1, #2, #3, #4, #5, #7' }) })] }]);
    await f.run();
    assert.ok(f.out[0].endsWith('too many dependencies'));
  });
  test('a task no AI ever takes does not stand in front of the others of its project', async () => {
    const f = fleet([{ id: 1, tasks: waiting(4) }]);
    for (let i = 0; i < 12; i++) { await f.run(NOW + i * (PICK_UP_MS.event + 1)); for (const t of f.repos[1].tasks.slice(1)) if (stateOf(t) === 'ready') t.state = 'closed'; }
    assert.deepEqual(f.repos[1].tasks.map((t) => t.state), ['open', 'closed', 'closed', 'closed']);
    assert.deepEqual(f.gh.comments.length <= 1, true);
  });
});

describe('a start nobody picked up', () => {
  test('after the time of the AI it goes back to the queue, behind the others of its project, and is tried again', async () => {
    for (const pickUp of ['event', 'hourly']) {
      const f = fleet([{ id: 1, tasks: waiting(1) }], { pickUp });
      await f.run();
      await f.run(NOW + PICK_UP_MS[pickUp]);
      assert.deepEqual([f.state(1, 1), f.gh.writes().length], ['ready', 1]);
      await f.run(NOW + PICK_UP_MS[pickUp] + 1);
      assert.deepEqual(f.gh.writes().map((c) => c.body.labels[1]), ['prompt:pripraveno', 'prompt:ve-fronte', 'prompt:pripraveno']);
      assert.equal(f.memory().seen['1#1'], NOW + PICK_UP_MS[pickUp] + 1);
    }
  });

  test('taken by the AI a moment before the check: its label stays', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }]);
    await f.run();
    f.repos[1].before = (method, more, t) => { if (method === 'GET' && !more) t.labels = [{ name: 'prompt' }, { name: 'prompt:bezi' }]; };
    await f.run(NOW + HOUR);
    assert.deepEqual([f.state(1, 1), f.gh.writes().length, f.memory().started], ['running', 1, {}]);
  });

  test('when nobody takes anything it stops, says so ONCE and tries one task in an hour; the first one taken starts it again', async () => {
    const f = fleet([{ id: 1, tasks: waiting(3) }, { id: 2, tasks: waiting(3) }]);
    let now = NOW;
    for (let i = 0; i < 40; i++) { await f.run(now); now += PICK_UP_MS.event + 1; }
    const starts = f.gh.writes().filter((c) => c.body.labels?.includes('prompt:pripraveno')).length, hours = (now - NOW) / PROBE_MS;
    assert.ok(starts <= LOST_MAX.group + 1 + hours, `${starts} starts in ${hours} hours`);
    assert.ok(starts > 5, 'but it does not give up');
    assert.equal(f.gh.comments.length, 1);
    assert.match(f.gh.comments[0].text, /limit předplatného/);
    const started = () => [1, 2].flatMap((id) => f.repos[id].tasks).find((t) => stateOf(t) === 'ready');
    while (!started()) await f.run(now += PICK_UP_MS.event);
    const taken = started(), home = f.repos[1].tasks.includes(taken) ? '/p1/' : '/p2/', inHome = () => f.gh.writes().filter((c) => c.path.includes(home)).length, again = inHome();
    taken.labels = [{ name: 'prompt' }, { name: 'prompt:bezi' }];
    await f.run(now += 60_000);
    assert.equal(inHome(), again, 'its project is full');
    taken.state = 'closed';
    await f.run(now += 60_000);
    assert.equal(inHome(), again + 1, 'the next one of that project starts at once');
  });

  test('an account of an AI that has run out is recognised over all projects together', async () => {
    const f = fleet([1, 2, 3, 4].map((id) => ({ id, tasks: waiting(1) })));
    let now = NOW;
    for (let i = 0; i < 9; i++) { await f.run(now); now += PICK_UP_MS.event + 1; }
    const starts = f.gh.writes().filter((c) => c.body.labels?.includes('prompt:pripraveno')).length;
    assert.ok(starts <= 4 + (now - NOW) / PROBE_MS + 1, String(starts));
    assert.equal(f.gh.comments.length, 1);
  });

  test('one project whose AI is not switched on does not hold the others', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }, { id: 2, cap: 2, tasks: waiting(20) }], { limit: 2 });
    let now = NOW;
    for (let i = 0; i < 6; i++) {
      await f.run(now);
      for (const t of f.repos[2].tasks) if (stateOf(t) === 'ready') t.state = 'closed'; // done at once
      now += PICK_UP_MS.event + 1;
    }
    assert.ok(f.repos[2].tasks.filter((t) => t.state === 'closed').length >= 6);
    const inFirst = f.gh.writes().filter((c) => c.path.includes('/p1/') && c.body.labels?.includes('prompt:pripraveno')).length;
    assert.deepEqual([inFirst <= LOST_MAX.project + 1, f.gh.comments.length], [true, 1], `${inFirst} starts in the first one, told once`);
  });

  test('the AI of the second project stops too: its person has not heard of it yet', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }, { id: 2, tasks: waiting(5) }]);
    for (let i = 0; i < 4; i++) {
      await f.run(NOW + i * (PICK_UP_MS.event + 1));
      if (i === 0) f.repos[2].tasks[0].state = 'closed';
    }
    assert.deepEqual(f.gh.comments.map((c) => c.name), ['firma/p1', 'firma/p2']);
  });

  test('a task a person has started or returned is not touched', async () => {
    const f = fleet([{ id: 1, tasks: [task(1, 'ready')] }]);
    for (const hours of [0, 1, 30]) await f.run(NOW + hours * HOUR);
    assert.deepEqual(f.gh.writes(), []);
    const g = fleet([{ id: 1, tasks: waiting(1) }]);
    await g.run();
    g.repos[1].tasks[0].labels = [{ name: 'prompt' }, { name: 'prompt:navrh' }];
    await g.run(NOW + HOUR);
    assert.equal(g.gh.writes().length, 1);
    const h = fleet([{ id: 1, tasks: waiting(1) }]); // returned to the queue by hand: nothing was taken, so what was lost stays counted
    await h.run();
    await h.run(NOW + HOUR);
    h.repos[1].tasks[0].labels = [{ name: 'prompt' }, { name: 'prompt:ve-fronte' }];
    await h.run(NOW + HOUR + 60_000);
    assert.equal(h.memory().lost[1], 1);
  });
});

describe('several groups and trouble', () => {
  test('a project that left the installation does not stop the others; its place in the queue is kept', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }, { id: 2, tasks: waiting(1) }], { limit: 0 });
    await f.run();
    f.repos[1].gone = true;
    f.kv.store.set(`${GROUP_PREFIX}77`, f.kv.store.get(`${GROUP_PREFIX}77`).replace('"limit":0', '"limit":5'));
    await f.run(NOW + HOUR);
    assert.deepEqual([f.state(1, 1), f.state(2, 1), f.memory().seen['1#1']], ['waiting', 'ready', NOW]);
    assert.ok(f.out.includes('fleet live 77 project 1 is not reachable any more'));
  });

  test('groups take turns inside the calls of one invocation, and a broken one does not stop the next', async () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, order: i, cap: 1 })), f = fleet(ten.map((p) => ({ id: p.id })));
    const ids = ten.map((p) => p.id), one = JSON.stringify({ v: 1, limit: 1, pickUp: 'event', projects: ten });
    f.kv.store.clear();
    for (const id of ids) f.kv.store.set(`${GROUP_PREFIX}${id * 100}`, id === 2 ? '{' : one);
    const served = [];
    for (let i = 0; i < ids.length; i++) { const from = f.gh.calls.length; await f.run(NOW + i * 60_000); assert.ok(!f.out.some((l) => l.includes('error')), f.out.join()); const mine = f.gh.calls.slice(from); assert.ok(mine.length <= FLEET_CALLS); served.push(...mine.filter((c) => c.path.startsWith('/app/')).map((c) => c.path.split('/')[3])); }
    for (const id of ids.filter((x) => x !== 2)) assert.ok(served.includes(String(id * 100)), String(id));
  });

  test('the connection breaks right after GitHub changed the label: the start is known and can be taken back', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }]);
    f.repos[1].down = (method) => { if (method !== 'PUT') return false; assert.deepEqual(f.memory().started, { '1#1': NOW }, 'written down before the label'); f.repos[1].tasks[0].labels = [{ name: 'prompt' }, { name: 'prompt:pripraveno' }]; return true; };
    await f.run();
    assert.deepEqual([f.state(1, 1), f.memory().started], ['ready', { '1#1': NOW }]);
    delete f.repos[1].down;
    await f.run(NOW + PICK_UP_MS.event + 1);
    assert.equal(f.memory().lost[1], 1);
  });
  test('a message that could not be written is written next time', async () => {
    const f = fleet([{ id: 1, silent: true, tasks: waiting(1) }]);
    let now = NOW;
    for (let i = 0; i < 4; i++) { await f.run(now); now += PICK_UP_MS.event + 1; }
    assert.deepEqual([f.gh.comments.length, f.memory().told], [0, {}]);
    f.repos[1].silent = false;
    for (let i = 0; i < 12; i++) { await f.run(now); now += PICK_UP_MS.event + 1; }
    assert.equal(f.gh.comments.length, 1);
  });
  test('a project GitHub does not show stops nobody; what was started there keeps its place', async () => {
    for (const status of [403, 451, 410]) {
      const f = fleet([{ id: 1, tasks: waiting(1) }, { id: 2, tasks: waiting(1) }], { limit: 1 });
      f.repos[1].status = status;
      await f.run();
      assert.equal(f.state(2, 1), 'ready', String(status));
      const g = fleet([{ id: 1, tasks: waiting(1) }, { id: 2, tasks: waiting(1) }], { limit: 1 });
      await g.run();
      g.repos[1].status = status;
      await g.run(NOW + 60_000);
      assert.equal(g.state(2, 1), 'waiting');
      assert.ok(g.out.includes(`fleet live 77 project 1 cannot be read ${status}`));
    }
  });

  test('an error in the middle keeps what has been started; no text, name or person gets into the log or KV', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }, { id: 2, tasks: waiting(1) }]);
    f.repos[2].before = () => { throw new TypeError(SECRET); };
    await f.run();
    assert.deepEqual(Object.keys(f.memory().started), ['1#1']);
    const kept = [...f.out, ...f.kv.store.values()].join('\n');
    for (const word of [SECRET, 'firma', 'filip', 'ghs_']) assert.ok(!kept.includes(word), word);
  });
});
