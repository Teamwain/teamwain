// T6c: the pure parts of the `actions` run mode - defaults, cron check, credentials parser, trust in the restored state, the path variables of the loader.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTIONS_DEFAULTS, DISPATCH_MODES, PATH_ENV, actionsValues, cronProblem, isActionsMode } from '../actions-config.mjs';
import { MARKER_VERSION, decideMode, judgeState, markerOf, parseDotenv } from '../actions-state.mjs';
import { envPaths, serverPaths } from '../dispatcher-context.mjs';

const schema = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'schemas', 'teamwain.config.schema.json'), 'utf8'));
const NOW = new Date('2026-12-10T10:00:00Z');
const marker = (o = {}) => ({ schemaVersion: MARKER_VERSION, phase: 'done', status: 'ok', runId: '1-1', startedAt: NOW.toISOString(), ...o });

describe('defaults and modes', () => {
  test('the defaults equal the x-default values of the schema (one source, pinned)', () => {
    const props = schema.properties.dispatch.properties.actions.properties;
    for (const [k, v] of Object.entries(ACTIONS_DEFAULTS)) assert.equal(props[k]['x-default'], v, k);
    assert.deepEqual(Object.keys(props).sort(), Object.keys(ACTIONS_DEFAULTS).sort());
    assert.deepEqual(schema.properties.dispatch.properties.mode.enum, [...DISPATCH_MODES]);
  });
  test('the default is shadow (fail closed) and every run every 15 minutes', () => {
    assert.equal(ACTIONS_DEFAULTS.mode, 'shadow');
    assert.equal(ACTIONS_DEFAULTS.labelMode, 'shadow');
    assert.equal(ACTIONS_DEFAULTS.cron, '*/15 * * * *');
  });
  test('actionsValues: the project wins, the rest is defaulted; isActionsMode only for exactly `actions`', () => {
    assert.deepEqual(actionsValues({ dispatch: { mode: 'actions', actions: { cron: '7/30 * * * *' } } }), { ...ACTIONS_DEFAULTS, cron: '7/30 * * * *' });
    assert.deepEqual(actionsValues({}), ACTIONS_DEFAULTS);
    assert.equal(isActionsMode({ dispatch: { mode: 'actions' } }), true);
    for (const m of ['server', 'manual', 'ACTIONS', undefined]) assert.equal(isActionsMode({ dispatch: { mode: m } }), false);
  });
  test('cronProblem: GitHub runs a schedule at most every 5 minutes', () => {
    for (const ok of ['*/15 * * * *', '*/5 * * * *', '3,33 * * * *', '0 6-18 * * 1-5']) assert.equal(cronProblem(ok), null, ok);
    for (const bad of ['* * * * *', '*/4 * * * *', '*/15 * * *', '', undefined]) assert.notEqual(cronProblem(bad), null, String(bad));
  });
});

describe('parseDotenv (the lines of dispatch.env)', () => {
  test('NAME=value, comments, blank lines, quotes around a value', () => {
    const r = parseDotenv('# comment\n\nROUTINE_ID=abc\nROUTINE_TOKEN="sk-x y"\nOTHER=\'q\'\r\nEMPTY=\n');
    assert.deepEqual(r.env, { ROUTINE_ID: 'abc', ROUTINE_TOKEN: 'sk-x y', OTHER: 'q', EMPTY: '' });
    assert.deepEqual(r.problems, []);
  });
  test('names that move code or the runner are refused, bad lines too - and a problem never carries a value', () => {
    const r = parseDotenv('NODE_OPTIONS=--require /x\nPATH=/evil\nGITHUB_TOKEN=ghp_SECRET\nTEAMWAIN_PROJECT_ROOT=/x\nlower=1\nnot a line SECRETVALUE\nOK_ONE=1');
    assert.deepEqual(r.env, { OK_ONE: '1' });
    assert.equal(r.problems.length, 6);
    assert.doesNotMatch(r.problems.join('\n'), /ghp_SECRET|SECRETVALUE|--require/);
  });
  test('nothing is parsed from a non-string', () => assert.deepEqual(parseDotenv(undefined), { env: {}, problems: [] }));
});

describe('trust in the restored state (fail closed)', () => {
  test('judgeState', () => {
    assert.equal(judgeState({ restored: false, marker: null }), 'missing');
    assert.equal(judgeState({ restored: true, marker: null }), 'invalid');
    assert.equal(judgeState({ restored: true, marker: marker({ schemaVersion: 99 }) }), 'invalid');
    assert.equal(judgeState({ restored: true, marker: marker({ phase: 'weird' }) }), 'invalid');
    assert.equal(judgeState({ restored: true, marker: marker({ phase: 'running' }) }), 'unclean');
    assert.equal(judgeState({ restored: true, marker: marker({ status: 'unconfirmed' }) }), 'unconfirmed');
    assert.equal(judgeState({ restored: true, marker: marker() }), 'ok');
  });
  test('a state that is not ok is shadow whatever is configured; only a person confirms it', () => {
    for (const judged of ['missing', 'invalid', 'unclean', 'unconfirmed']) {
      const d = decideMode({ configured: 'live', judged });
      assert.deepEqual([d.mode, d.status], ['shadow', 'unconfirmed'], judged);
      assert.ok(d.reason, judged);
      const c = decideMode({ configured: 'live', judged, confirm: true });
      assert.deepEqual([c.mode, c.status], ['live', 'ok'], judged);
    }
  });
  test('an ok state runs as configured; anything but exactly live is shadow; confirm is only `true`', () => {
    assert.equal(decideMode({ configured: 'live', judged: 'ok' }).mode, 'live');
    for (const m of ['shadow', 'LIVE', 'on', undefined, null]) assert.equal(decideMode({ configured: m, judged: 'ok' }).mode, 'shadow', String(m));
    assert.equal(decideMode({ configured: 'live', judged: 'missing', confirm: 'true' }).mode, 'shadow');
  });
  test('markerOf: running has no savedAt, done has', () => {
    const r = markerOf({ phase: 'running', status: 'ok', runId: 5, now: NOW });
    const d = markerOf({ phase: 'done', status: 'ok', runId: 5, now: NOW, startedAt: '2026-12-10T09:00:00.000Z' });
    assert.equal(r.savedAt, undefined);
    assert.deepEqual([d.savedAt, d.startedAt, d.runId], [NOW.toISOString(), '2026-12-10T09:00:00.000Z', '5']);
  });
});

describe('path variables of the loader (an Actions runner has no fixed absolute path)', () => {
  test('envPaths takes only the known variables, non-empty strings', () => {
    assert.deepEqual(envPaths({ [PATH_ENV.mode]: '/tmp/a/mode', [PATH_ENV.githubToken]: '/tmp/a/t', [PATH_ENV.labelMode]: '', OTHER: '/x' }), { mode: '/tmp/a/mode', githubToken: '/tmp/a/t' });
    assert.deepEqual(envPaths(undefined), {});
  });
  test('an env path wins over the project path and is validated like a configured one', () => {
    assert.deepEqual(serverPaths({ mode: '/etc/x/mode', ...envPaths({ [PATH_ENV.mode]: '/tmp/r/mode' }) }), { mode: '/tmp/r/mode' });
    assert.throws(() => serverPaths(envPaths({ [PATH_ENV.mode]: 'relative/mode' })), /absolute path/);
    assert.throws(() => serverPaths(envPaths({ [PATH_ENV.githubToken]: '/tmp/../etc/passwd' })), /without \.\./);
  });
});
