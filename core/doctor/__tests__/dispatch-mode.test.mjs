// Doctor `dispatch-mode` (offline) and `online-dispatch-secrets` (T6c): who starts the Dispatcher tick. Synthetic facts, a fake read-only client; no disk, no network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS_SECRETS } from '#core/dispatch/actions-config.mjs';
import { checkDispatchActionsOnline, checkDispatchMode } from '../checks-dispatch.mjs';
import { CHECKS } from '../run.mjs';
import { onlineChecks } from '../online.mjs';
import { baseFacts, errorIds, ids } from './helpers.mjs';

const facts = (dispatch, extra = (c) => c, over = {}) => baseFacts(over, (c) => extra({ ...c, ...(dispatch ? { dispatch } : {}), files: { ...c.files, dispatch: 'dispatch.json' }, adapters: { ...c.adapters, sessions: 'claude-routines' } }));

describe('offline', () => {
  test('is part of the offline checks; a project without `dispatch` and without the caller is clean', () => {
    assert.ok(CHECKS.some(([id]) => id === 'dispatch-mode'));
    assert.deepEqual(checkDispatchMode(baseFacts()), []);
  });
  test('actions and the `server` section together = an error; actions alone, server with its section, manual = clean', () => {
    assert.deepEqual(errorIds(checkDispatchMode(facts({ mode: 'actions' }, (c) => ({ ...c, server: {} })))), ['dispatch-mode']);
    assert.deepEqual(checkDispatchMode(facts({ mode: 'actions' })), []);
    assert.deepEqual(checkDispatchMode(facts({ mode: 'server' }, (c) => ({ ...c, server: {} }))), []);
    assert.deepEqual(checkDispatchMode(facts({ mode: 'manual' })), []);
  });
  test('server mode without the `server` section = an error', () => assert.deepEqual(errorIds(checkDispatchMode(facts({ mode: 'server' }))), ['dispatch-mode']));
  test('the caller dispatch-tick.yml installed outside the actions mode = an error (a second ticker)', () => {
    const workflows = { 'dispatch-tick.yml': 'name: x' };
    assert.deepEqual(errorIds(checkDispatchMode(facts({ mode: 'server' }, (c) => ({ ...c, server: {} }), { workflows }))), ['dispatch-mode']);
    assert.deepEqual(errorIds(checkDispatchMode(facts(undefined, (c) => c, { workflows }))), ['dispatch-mode']);
    assert.deepEqual(checkDispatchMode(facts({ mode: 'actions' }, (c) => c, { workflows })), []);
  });
  test('dispatch.actions with another mode is only a warning (ignored values)', () => assert.deepEqual(ids(checkDispatchMode(facts({ mode: 'manual', actions: { cron: '*/15 * * * *' } }))), ['warn:dispatch-mode']));
  test('actions needs files.dispatch', () => assert.deepEqual(errorIds(checkDispatchMode(facts({ mode: 'actions' }, (c) => { const { dispatch, ...files } = c.files; void dispatch; return { ...c, files }; }))), ['dispatch-actions-data']));
  test('a cron GitHub would not run as written is an error', () => {
    for (const cron of ['* * * * *', '*/3 * * * *']) assert.deepEqual(errorIds(checkDispatchMode(facts({ mode: 'actions', actions: { cron } }))), ['dispatch-actions-cron'], cron);
    assert.deepEqual(checkDispatchMode(facts({ mode: 'actions', actions: { cron: '*/30 * * * *' } })), []);
  });
  test('sessions `none`: live = an error, shadow = a warning', () => {
    const none = (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'none' } });
    assert.deepEqual(ids(checkDispatchMode(facts({ mode: 'actions', actions: { mode: 'live' } }, none))), ['error:dispatch-actions-sessions']);
    assert.deepEqual(ids(checkDispatchMode(facts({ mode: 'actions' }, none))), ['warn:dispatch-actions-sessions']);
  });
});

const fake = (routes) => ({ call: async (method, path) => { const r = routes[path.replace(/\?.*$/, '')]; if (r === undefined) { const e = new Error('nf'); e.status = 404; throw e; } if (r instanceof Error) throw r; return r; } });
const ENV = '/repos/acme/demo/environments/teamwain-dispatch';

describe('online', () => {
  const f = facts({ mode: 'actions' });
  test('the environment and the secret exist = no error (a missing own token is only a warning)', async () => {
    const out = await checkDispatchActionsOnline(fake({ [ENV]: {}, [`${ENV}/secrets`]: { secrets: [{ name: ACTIONS_SECRETS.env }] } }), f);
    assert.deepEqual(ids(out), ['warn:online-dispatch-secrets']);
    const both = await checkDispatchActionsOnline(fake({ [ENV]: {}, [`${ENV}/secrets`]: { secrets: [{ name: ACTIONS_SECRETS.env }, { name: ACTIONS_SECRETS.githubToken }] } }), f);
    assert.deepEqual(both, []);
  });
  test('actions without the sessions secret = an error; without the environment = an error', async () => {
    assert.deepEqual(errorIds(await checkDispatchActionsOnline(fake({ [ENV]: {}, [`${ENV}/secrets`]: { secrets: [] } }), f)), ['online-dispatch-secrets']);
    assert.deepEqual(errorIds(await checkDispatchActionsOnline(fake({}), f)), ['online-dispatch-secrets']);
  });
  test('an unreadable environment is a warning, never a pass; another mode checks nothing', async () => {
    const denied = Object.assign(new Error('x'), { status: 403 });
    assert.deepEqual(ids(await checkDispatchActionsOnline(fake({ [ENV]: denied }), f)), ['warn:online-dispatch-secrets']);
    assert.deepEqual(await checkDispatchActionsOnline(fake({}), facts({ mode: 'server' }, (c) => ({ ...c, server: {} }))), []);
  });
  test('wired into onlineChecks, which stays read-only', async () => {
    const calls = [];
    const gh = { call: async (m, p) => { calls.push(`${m} ${p}`); const e = new Error('nf'); e.status = 404; throw e; } };
    const out = await onlineChecks(f, gh);
    assert.ok(out.some((x) => x.id === 'online-dispatch-secrets'));
    assert.ok(calls.every((c) => c.startsWith('GET ')));
  });
});

describe('T69g2: trigger worker', () => {
  const worker = (workflows) => facts({ mode: 'actions', actions: { trigger: 'worker' } }, (c) => c, { workflows });
  test('a schedule left in the installed tick = a warning (+ the info line); a tick without it = only the info line', () => {
    assert.deepEqual(ids(checkDispatchMode(worker({ 'dispatch-tick.yml': 'on:\n  schedule:\n    - cron: "*/15 * * * *"\n' }))), ['warn:dispatch-worker-trigger', 'info:dispatch-worker-trigger']);
    assert.deepEqual(ids(checkDispatchMode(worker({ 'dispatch-tick.yml': 'on:\n  workflow_dispatch:\n' }))), ['info:dispatch-worker-trigger']);
  });
  test('the info line names the consequence (the tick does not run) and the label; a commented schedule is no schedule', () => {
    const info = checkDispatchMode(worker({ 'dispatch-tick.yml': 'on:\n  # schedule:\n  workflow_dispatch:\n' }));
    assert.deepEqual(ids(info), ['info:dispatch-worker-trigger']);
    assert.match(info[0].message, /does not run at all/);
    assert.match(info[0].message, /teamwain:tick-worker/);
  });
  test('worker with ai.mode chat-task: no crash, the same findings', () => {
    const c = facts({ mode: 'actions', actions: { trigger: 'worker' } }, (x) => ({ ...x, ai: { ...x.ai, mode: 'chat-task' } }), { workflows: { 'dispatch-tick.yml': 'on:\n  workflow_dispatch:\n' } });
    assert.deepEqual(ids(checkDispatchMode(c)), ['info:dispatch-worker-trigger']);
  });
  test('online: the missing opt-in label = a warning, present = clean, unreadable = a warning; cron / another mode ask nothing', async () => {
    const f = worker({});
    const ENVR = { [ENV]: {}, [`${ENV}/secrets`]: { secrets: [{ name: ACTIONS_SECRETS.env }, { name: ACTIONS_SECRETS.githubToken }] } };
    const L = '/repos/acme/demo/labels/teamwain%3Atick-worker';
    assert.deepEqual(ids(await checkDispatchActionsOnline(fake(ENVR), f)), ['warn:online-dispatch-worker-label']);
    assert.deepEqual(await checkDispatchActionsOnline(fake({ ...ENVR, [L]: {} }), f), []);
    assert.deepEqual(ids(await checkDispatchActionsOnline(fake({ ...ENVR, [L]: Object.assign(new Error('x'), { status: 403 }) }), f)), ['warn:online-dispatch-worker-label']);
    assert.deepEqual(await checkDispatchActionsOnline(fake(ENVR), facts({ mode: 'actions' })), []);
  });
  test('the default trigger (cron) adds nothing', () => assert.deepEqual(checkDispatchMode(facts({ mode: 'actions' })), []));
});
