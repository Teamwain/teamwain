// Wizard backend (T35l, #1170): the shared queue of several projects. It starts an AI on the account of a person, so most tests say what must NOT start. No network, no AI.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sharedBoth } from '#core/queue/day-claim.mjs';
import { parseMeta } from '#core/queue/prompt-issue.mjs';
import { WAITING_LABEL } from '#core/human/constants.mjs';
import { accepts } from '#core/protocol/tokens.mjs';
import { touchesCollide } from '#core/risk/risk.mjs';
import worker from '../../../worker/src/index.mjs';
import { NOW, HOUR, at, body, task, names, json, fleet, waiting } from './worker-fleet-harness.mjs';
import { FLEET_CRON, fleetMode, GROUP_PREFIX, parseGroup, PICK_UP_MS, runFleetCron, STUCK_MS } from '../../../worker/src/fleet.mjs';
import { collide, headerOf, LABELS, stateOf, swapped } from '../../../worker/src/fleet-task.mjs';
import { CLOSING_PREFIX } from '../../../worker/src/session.mjs';
import { fakeKv, makeEnv } from './worker-harness.mjs';

describe('the switch', () => {
  test('anything but exactly `shadow` or `live` does nothing at all; git keeps it off and without its Cron Trigger', async () => {
    for (const mode of [null, '', 'off', 'LIVE', 'true']) {
      const f = fleet([{ id: 1, tasks: waiting(1) }], { mode });
      assert.equal(fleetMode({ FLEET_MODE: mode }), 'off');
      await f.run();
      assert.deepEqual([f.gh.calls, f.out, f.kv.store.size], [[], [], 1]);
    }
    const toml = readFileSync(new URL('../../../worker/wrangler.toml', import.meta.url), 'utf8');
    assert.match(toml, /^FLEET_MODE = "off"$/m);
    assert.ok(!/^crons = .*$/m.exec(toml)[0].includes(FLEET_CRON));
    assert.ok(toml.includes(`"${FLEET_CRON}"`));
  });

  test('`shadow` reads with a token that cannot write, says what would start and changes nothing', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }, { id: 2, tasks: waiting(1) }], { mode: 'shadow' });
    await f.run();
    assert.deepEqual(f.gh.writes(), []);
    assert.deepEqual(f.gh.calls[0].body.permissions, { issues: 'read' });
    assert.deepEqual(f.out, ['fleet shadow 77 1#1: would start', 'fleet shadow 77 2#1: would start']);
  });

  test('its own Cron Trigger runs only the queue, the other one never does; the emergency stop stops it', async () => {
    for (const [cron, stop, runs] of [[FLEET_CRON, undefined, true], ['*/15 * * * *', undefined, false], [FLEET_CRON, 'on', false]]) {
      const reads = [], real = globalThis.fetch, kv = { ...fakeKv(), list: async ({ prefix }) => { reads.push(prefix); return { keys: [] }; } }, work = [], log = console.log;
      console.log = () => {}; globalThis.fetch = async () => json(404, {});
      try { await worker.scheduled({ cron }, { ...makeEnv({ FLEET_MODE: 'live', EMERGENCY_STOP: stop }), SESSIONS: kv }, { waitUntil: (p) => work.push(p) }); await Promise.all(work); } finally { console.log = log; globalThis.fetch = real; }
      assert.deepEqual(reads.filter((prefix) => prefix !== CLOSING_PREFIX), runs ? [GROUP_PREFIX] : [], `${cron} ${stop}`); // the other one reads which sign-ins are to end (T157)
    }
  });
});

describe('who starts', () => {
  test('the most important project fills its places, the rest goes to the next one (the table of the proposal)', async () => {
    const f = fleet([{ id: 1, cap: 4, tasks: waiting(6) }, { id: 2, tasks: waiting(2) }, { id: 3, tasks: waiting(3) }]);
    await f.run();
    assert.deepEqual([1, 2, 3].map((id) => f.repos[id].tasks.filter((t) => stateOf(t) === 'ready').length), [4, 1, 0]);
    assert.deepEqual(names(f.repos[1].tasks[0]), ['prompt', 'prompt:pripraveno']);
  });

  test('what waits longer than a day goes first; the time is counted from the first check that saw it', async () => {
    const f = fleet([{ id: 1, tasks: [task(1, 'running')] }, { id: 2, tasks: waiting(1) }, { id: 3, tasks: waiting(1) }], { limit: 1 });
    await f.run();
    f.repos[2].tasks.length = 0;
    await f.run(NOW + HOUR);
    f.repos[2].tasks.push(task(9, 'waiting'));
    f.repos[1].tasks.length = 0;
    await f.run(NOW + 25 * HOUR);
    assert.deepEqual([f.state(2, 9), f.state(3, 1)], ['waiting', 'ready']);
  });

  test('running tasks, repairs and started ones take a place; a question to a person, a blocked and a dead one do not', async () => {
    const old = { updated_at: at(NOW - STUCK_MS - 1) };
    const cases = [[task(5, 'running'), false], [task(5, 'fixing'), false], [task(5, 'ready'), false], [task(5, 'running', old), true], [task(5, 'ready', { updated_at: at(NOW - PICK_UP_MS.event - 1) }), true],
      [task(5, 'running', { labels: ['prompt', 'prompt:bezi', WAITING_LABEL].map((name) => ({ name })) }), true], [task(5, 'blocked'), true], [task(5, null), true]];
    for (const [other, starts] of cases) {
      const f = fleet([{ id: 1, tasks: [other, task(6, 'waiting')] }]);
      await f.run();
      assert.equal(f.state(1, 6), starts ? 'ready' : 'waiting', JSON.stringify(names(other)));
    }
  });

  test('two tasks of one project that change the same files never run together, also behind an old dead one', async () => {
    for (const [first, second, together] of [['src/a.js', 'src/b.js', true], ['src/**', 'src/b.js', false], ['src', 'src/b.js', false]]) {
      const f = fleet([{ id: 1, cap: 3, tasks: [task(5, 'running', { body: body({ touches: first }), updated_at: at(NOW - 2 * STUCK_MS) }), task(6, 'waiting', { body: body({ touches: second }) })] }]);
      await f.run();
      assert.equal(f.state(1, 6) === 'ready', together, `${first} ${second}`);
    }
  });

  test('a dependency has to be finished: open, not planned and unknown ones hold the task', async () => {
    const closed = (over) => task(3, null, { state: 'closed', state_reason: 'completed', ...over });
    for (const [other, starts] of [[closed(), true], [closed({ state_reason: 'not_planned' }), false], [task(3, 'running', { updated_at: at(0) }), false], [task(3, null, { labels: [] }), false], [task(4, null), false]]) {
      const f = fleet([{ id: 1, cap: 2, tasks: [other, task(6, 'waiting', { body: body({ depends: '#3', touches: 'z.js' }) })] }]);
      await f.run();
      assert.equal(f.state(1, 6), starts ? 'ready' : 'waiting', JSON.stringify(other.state_reason ?? names(other)));
    }
  });
});

describe('files and places of work that is not running', () => {
  test('a task whose change waits for a review holds its files, but no place', async () => {
    for (const [touches, state] of [['src/a.js', 'waiting'], ['src/b.js', 'ready']]) {
      const f = fleet([{ id: 1, tasks: [task(5, 'review', { body: body({ touches: 'src/a.js' }), updated_at: at(0) }), task(6, 'waiting', { body: body({ touches }) })] }], { limit: 1 });
      await f.run();
      assert.equal(f.state(1, 6), state, touches);
    }
  });
  test('a change under repair takes a place (its label is on the change, not on the task), an old one does not', async () => {
    for (const [updated_at, state] of [[at(NOW), 'waiting'], [at(NOW - STUCK_MS - 1), 'ready']]) {
      const f = fleet([{ id: 1, tasks: waiting(1), pulls: [task(50, 'fixing', { labels: [{ name: 'needs-fix' }], pull_request: {}, updated_at })] }], { limit: 1 });
      await f.run();
      assert.equal(f.state(1, 1), state, updated_at);
    }
  });
  test('a task that is itself under repair takes one place, not two', async () => {
    const f = fleet([{ id: 1, tasks: [task(5, 'fixing'), task(6, 'waiting')], cap: 2 }], { limit: 2 });
    await f.run();
    assert.equal(f.state(1, 6), 'ready');
  });
  test('an open change with the label of a task is no task', async () => {
    const f = fleet([{ id: 1, tasks: [], pulls: [task(50, 'waiting', { pull_request: {} })] }]);
    await f.run();
    assert.deepEqual(f.gh.writes(), []);
  });
  test('the files are compared by the text read right before the start', async () => {
    const f = fleet([{ id: 1, cap: 2, tasks: [task(5, 'running', { body: body({ touches: 'src/a.js' }) }), task(6, 'waiting', { body: body({ touches: 'src/b.js' }) })], before: (method, more, t) => { if (method === 'GET' && !more) t.body = body({ touches: 'src/a.js' }); } }]);
    await f.run();
    assert.equal(f.state(1, 6), 'waiting');
  });
});

describe('what must never start', () => {
  const never = async (over, repo = {}) => {
    const f = fleet([{ id: 1, tasks: [task(1, 'waiting', over)], ...repo }, { id: 2, tasks: waiting(1) }]);
    await f.run();
    assert.deepEqual([f.state(1, 1), f.state(2, 1)], ['waiting', 'ready'], 'and the next project goes on');
    return f;
  };
  test('a task of somebody who may not write into the project', async () => {
    for (const permission of [undefined, 'read', 'none']) for (const author_association of ['NONE', 'CONTRIBUTOR', 'MEMBER', 'COLLABORATOR']) await never({ user: { login: 'cizi' }, author_association }, { permissions: { cizi: permission } });
    for (const permission of ['write', 'admin']) {
      const f = fleet([{ id: 1, tasks: [task(1, 'waiting', { user: { login: 'eva' }, author_association: 'NONE' })], permissions: { eva: permission } }]);
      await f.run();
      assert.equal(f.state(1, 1), 'ready');
    }
  });
  test('a task without a header, with a broken one or one that does not say what it changes', async () => {
    for (const text of ['', 'prosím oprav to', '<!-- prompt-meta v2\ntouches: a.js\n-->', '<!-- prompt-meta v1\ntouches: a.js', '<!-- prompt-meta v1\ntouches:\n-->', '<!-- prompt-meta v1\ntouches: a.js\ntouches: b.js\n-->', '<!-- prompt-meta v1\ntouches: ../a.js\n-->', '<!-- prompt-meta v1\ntouches: a.js\ndepends: vše\n-->']) await never({ body: text });
  });
  test('a task that changed since the list was read, and one GitHub will not let us label', async () => {
const f = fleet([{ id: 1, tasks: waiting(1), before: (method, more, t) => { if (method === 'GET' && !more) t.labels.push({ name: 'prompt:blokovano' }); } }]);
    await f.run();
    assert.deepEqual(f.gh.writes(), []);
    await never({}, { refuses: true });
  });
  test('nothing starts when a project has more tasks than we read, and when the limit is zero', async () => {
    const f = fleet([{ id: 1, tasks: [...Array(200)].map((_, i) => task(i + 1, null)) }, { id: 2, tasks: waiting(1) }]);
    await f.run();
    assert.deepEqual([f.gh.writes(), f.out], [[], ['fleet live 77 project 1 has too many tasks, nothing starts']]);
    const zero = fleet([{ id: 1, tasks: waiting(1) }], { limit: 0 });
    await zero.run();
    assert.deepEqual(zero.gh.writes(), []);
  });
  test('an app without its keys asks nothing', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1) }]), out = [];
    await runFleetCron({ fetch: f.gh.fetch, kv: f.kv, env: makeEnv({ FLEET_MODE: 'live', GH_APP_ID: 'SET_GH_APP_ID' }), now: NOW, sink: { log: (l) => out.push(l) } });
    assert.deepEqual([f.gh.calls, out], [[], ['fleet live the app is not set up']]);
  });
  test('labels a person added a moment ago stay, at the start and at the return', async () => {
    const f = fleet([{ id: 1, tasks: waiting(1), before: (method, more, t) => { if (method === 'GET' && !more && !names(t).includes('web')) t.labels.push({ name: 'web' }); } }]);
    const mine = f.repos[1].tasks[0];
    await f.run();
    assert.ok(names(mine).includes('web'));
    mine.labels = mine.labels.filter((l) => l.name !== 'web');
    await f.run(NOW + HOUR);
    assert.deepEqual(f.gh.writes()[1].body.labels, ['prompt', 'web', 'prompt:ve-fronte']);
  });
  test('a finished task that is still open does not start', async () => {
    const f = fleet([{ id: 1, tasks: [task(1, 'waiting', { labels: ['prompt', 'prompt:ve-fronte', 'prompt:slouceno'].map((name) => ({ name })) })] }]);
    await f.run();
    assert.deepEqual(f.gh.writes(), []);
  });
  test('a damaged group: nothing is asked and nothing starts', async () => {
    const good = { v: 1, limit: 2, pickUp: 'event', projects: [{ id: 1, order: 0, cap: 1 }] };
    assert.deepEqual(parseGroup(JSON.stringify(good)), { limit: 2, pickUp: 'event', projects: good.projects });
    for (const over of [{ v: 2 }, { limit: -1 }, { limit: '5' }, { pickUp: 'toString' }, { projects: [] }, { projects: [{ id: 1, order: 0 }] }, { projects: [good.projects[0], good.projects[0]] }, { projects: Array.from({ length: 11 }, (_, i) => ({ id: i + 1, order: 0, cap: 1 })) }]) {
      const f = fleet([{ id: 1, tasks: waiting(1) }], { group: JSON.stringify({ ...good, ...over }) });
      await f.run();
      assert.deepEqual(f.gh.calls, [], JSON.stringify(over));
    }
    for (const group of ['', '{', 'null']) assert.equal(parseGroup(group), null);
  });
});

describe('the rules shared with core', () => {
  test('the labels are those of the project', () => {
    for (const [mine, id] of [['ready', 'pripraveno'], ['running', 'bezi'], ['merged', 'slouceno'], ['blocked', 'blokovano']]) assert.deepEqual([...LABELS[mine]], accepts(`label.${id}`), id);
    assert.deepEqual([...LABELS.person], [WAITING_LABEL]);
    assert.equal(STUCK_MS, Number(/"stuckAfterHours": (\d+)/.exec(readFileSync(new URL('../../../templates/starter/work-queue.json', import.meta.url), 'utf8'))[1]) * HOUR);
    const en = { labels: [{ name: 'prompt' }, { name: 'Prompt:Queued' }, { name: 'web' }] };
    assert.deepEqual(swapped(en, 'waiting', 'ready'), ['prompt', 'web', 'prompt:ready']);
  });

  test('what collides in core collides here (4 000 random pairs)', () => {
    let seed = 7; const rnd = (n) => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; }; // mulberry32
    const part = () => ['a', 'ab', 'b', '*', '**', 'a*', '*.js', 'b.js', '?b'][rnd(9)], path = () => Array.from({ length: 1 + rnd(3) }, part).join('/') + (rnd(8) ? '' : '/'), some = () => Array.from({ length: 1 + rnd(2) }, path);
    let hits = 0;
    for (let i = 0; i < 4000; i++) {
      const [a, b] = [some(), some()], shared = rnd(4) ? [] : [a[0]];
      const both = rnd(2) ? shared : [], inBoth = sharedBoth(shared, both), inCore = touchesCollide(a, b, { sharedA: inBoth, sharedB: inBoth }).length > 0;
      hits += inCore;
      if (inCore) assert.ok(collide({ touches: a, shared }, { touches: b, shared: both }), JSON.stringify([a, b, shared]));
    }
    assert.ok(hits > 500);
    assert.equal(collide(null, { touches: ['a'], shared: [] }), true);
  });

  test('the header is read as in core', () => {
    const config = { meta: { version: 'v1', required: ['label', 'depends', 'touches', 'shared'], optional: [], listFields: ['depends', 'touches', 'shared'] }, repoCheck: { newFileMarker: '+' } };
    for (const text of ['<!-- prompt-meta v1\nlabel: X\ndepends: #3, 4\ntouches: +src/a.js, src/b/**\nshared: docs/x.md\n-->', '\n<!-- prompt-meta v1\r\ntouches: a.js\r\n-->\r\ntext']) {
      const { meta, errors } = parseMeta(text, config);
      assert.deepEqual([errors, headerOf(text)], [[], { depends: (meta.depends ?? []).map((d) => Number(d.replace('#', ''))), touches: meta.touches, shared: meta.shared ?? [] }]);
    }
  });
});
