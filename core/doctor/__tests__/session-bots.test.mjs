// T5a2: init fills `trust.sessionBots` per sessions adapter; doctor requires the bot of the adapter and forbids an approver in sessionBots; the schema accepts only `name[bot]` logins.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProjectConfig } from '#core/config/index.mjs';
import { runInit, starterConfig } from '#core/init/init.mjs';
import { checkSessionBots } from '../checks-session-bots.mjs';
import { CHECKS } from '../run.mjs';
import { baseFacts, errorIds, ids, readJson, tmp } from './helpers.mjs';

const withCfg = (sessions, trust) => baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, sessions }, trust: { ...c.trust, ...trust } }));

describe('init: trust.sessionBots per sessions adapter', () => {
  test('codex and agent-cli → github-actions[bot]; copilot → copilot-swe-agent[bot] + Copilot (T5a3); claude-routines / none → no key', () => {
    assert.deepEqual(starterConfig({ repo: 'acme/a', deploy: 'none', sessions: 'codex' }).trust.sessionBots, ['github-actions[bot]']);
    assert.deepEqual(starterConfig({ repo: 'acme/a', deploy: 'none', sessions: 'agent-cli', sessionAgent: 'codex' }).trust.sessionBots, ['github-actions[bot]']);
    assert.deepEqual(starterConfig({ repo: 'acme/a', deploy: 'none', sessions: 'copilot' }).trust.sessionBots, ['copilot-swe-agent[bot]', 'Copilot']);
    assert.deepEqual(starterConfig({ repo: 'acme/a', deploy: 'none', sessions: 'github-copilot' }).trust.sessionBots, ['copilot-swe-agent[bot]', 'Copilot']);
    assert.equal(starterConfig({ repo: 'acme/a', deploy: 'none', sessions: 'claude-routines' }).trust.sessionBots, undefined);
    assert.equal(starterConfig({ repo: 'acme/a', deploy: 'none' }).trust.sessionBots, undefined);
  });
  test('the written file passes the schema and the bot is NOT among the actors', () => {
    const dir = tmp();
    const r = runInit({ dir, repo: 'acme/app', sessions: 'copilot', teamwainDir: '/srv/pin', ref: 'v0.1.0' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const cfg = readJson(dir, 'teamwain.config.json');
    parseProjectConfig(cfg);
    assert.deepEqual(cfg.trust.sessionBots, ['copilot-swe-agent[bot]', 'Copilot']);
    assert.ok(!cfg.trust.actors.includes('copilot-swe-agent[bot]') && !cfg.trust.actors.includes('Copilot'));
  });
});

describe('schema: trust.sessionBots', () => {
  const cfg = (sessionBots) => ({ ...starterConfig({ repo: 'acme/a', deploy: 'none' }), trust: { actors: ['acme'], sessionBots } });
  test('default is an empty list; only `name[bot]` logins and the exact known `Copilot` are valid', () => {
    assert.deepEqual(parseProjectConfig(starterConfig({ repo: 'acme/a', deploy: 'none' })).trust.sessionBots, []);
    assert.deepEqual(parseProjectConfig(cfg(['github-actions[bot]'])).trust.sessionBots, ['github-actions[bot]']);
    assert.deepEqual(parseProjectConfig(cfg(['copilot-swe-agent[bot]', 'Copilot'])).trust.sessionBots, ['copilot-swe-agent[bot]', 'Copilot']);
    for (const bad of ['acme', 'copilot', 'COPILOT', 'Copilot[bot]x', 'Copilot ', 'Cop*', 'x[bot]y', '[bot]', '-a[bot]', '']) assert.throws(() => parseProjectConfig(cfg([bad])), /sessionBots/, bad);
  });
});

describe('doctor: session-bots', () => {
  test('no sessions adapter / claude-routines: nothing', () => {
    assert.deepEqual(checkSessionBots(baseFacts()), []);
    assert.deepEqual(checkSessionBots(withCfg('claude-routines', {})), []);
  });
  test('adapter without its bot in sessionBots = error (the REPORT would never be counted)', () => {
    for (const [adapter, bots] of [['codex', ['github-actions[bot]']], ['agent-cli', ['github-actions[bot]']], ['github-copilot', ['copilot-swe-agent[bot]', 'Copilot']]]) {
      assert.equal(checkSessionBots(withCfg(adapter, {})).length, bots.length, adapter);
      assert.deepEqual(ids(checkSessionBots(withCfg(adapter, {}))), bots.map(() => 'error:sessions-bot-missing'), adapter);
      for (const bot of bots) assert.ok(checkSessionBots(withCfg(adapter, {})).some((f) => f.message.includes(`"${bot}"`)), `${adapter} names ${bot}`);
      assert.deepEqual(checkSessionBots(withCfg(adapter, { sessionBots: bots })), [], adapter);
    }
    assert.deepEqual(ids(checkSessionBots(withCfg('github-copilot', { sessionBots: ['github-actions[bot]'] }))).length, 2, 'the wrong bot does not help');
    assert.deepEqual(ids(checkSessionBots(withCfg('github-copilot', { sessionBots: ['copilot-swe-agent[bot]'] }))), ['error:sessions-bot-missing'], 'both known forms are required: the one that is missing is named');
  });
  test('a bot both in actors and in sessionBots = error (an approver is never a session bot)', () => {
    const f = withCfg('codex', { actors: ['acme', 'github-actions[bot]'], sessionBots: ['github-actions[bot]'] });
    assert.deepEqual(ids(checkSessionBots(f)), ['error:sessions-bot-actor']);
    assert.deepEqual(errorIds(checkSessionBots(withCfg('claude-routines', { actors: ['x[bot]'], sessionBots: ['x[bot]'] }))), ['sessions-bot-actor']);
  });
  test('registered in the doctor check list', () => {
    assert.ok(CHECKS.some(([name, fn]) => name === 'session-bots' && fn === checkSessionBots));
  });
});
