// T69g2 (#664): `dispatch.actions.trigger` - who fires dispatch-tick.yml (cron = today, worker = the Teamwain Worker by workflow_dispatch). No disk, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildPlan } from '../plan.mjs';
import { starterConfig } from '../init.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { ACTIONS_DEFAULTS, TICK_TRIGGERS, TICK_WORKER_LABEL, isWorkerTrigger } from '#core/dispatch/actions-config.mjs';
// The Worker is a separate bundle: load its constant by URL (no static cross-package import; coupling-check).
const { OPT_IN_LABEL } = await import(new URL('../../../worker/src/tick-cron.mjs', import.meta.url));

const TICK = '.github/workflows/dispatch-tick.yml';
const ROOT = join(import.meta.dirname, '..', '..', '..');
const cfg = (extra = {}, aiMode) => {
  const base = starterConfig({ repo: 'o/r', owner: 'o', deploy: 'pages', sessions: 'claude-routines', dispatch: 'actions', repoRef: 'github.repository', ...(aiMode ? { aiMode } : {}) });
  return parseProjectConfig({ ...base, runners: undefined, files: { dispatch: 'deploy/dispatch.json' }, dispatch: { ...base.dispatch, actions: { ...(base.dispatch?.actions ?? {}), ...extra } } });
};
const tick = (c) => buildPlan(c, { vars: {}, ref: 'v1.2.3' }).files.find((f) => f.path === TICK)?.text;

test('without the key the rendered tick keeps its schedule (backward compatible, same bytes as an explicit cron)', () => {
  assert.match(tick(cfg()), /schedule:\n\s+- cron: '\*\/15 \* \* \* \*'/);
  assert.equal(tick(cfg()), tick(cfg({ trigger: 'cron' })));
});

test('without the key the rendered tick is byte for byte the golden output (before T69g2; no id-token without the Copilot relay)', () => {
  assert.equal(tick(cfg()), readFileSync(join(import.meta.dirname, 'fixtures', 'dispatch-tick.golden.yml'), 'utf8'));
});

test('trigger: worker renders no schedule but keeps workflow_dispatch', () => {
  const t = tick(cfg({ trigger: 'worker' }));
  assert.doesNotMatch(t, /schedule:|cron:|TICK-CRON/);
  assert.match(t, /workflow_dispatch:/);
});

test('trigger: worker together with ai.mode chat-task renders without an error', () => {
  const t = tick(cfg({ trigger: 'worker' }, 'chat-task'));
  assert.doesNotMatch(t, /schedule:/);
});

test('an unknown trigger value fails the schema', () => assert.throws(() => cfg({ trigger: 'webhook' })));

test('the label equals the Worker opt-in label; the default and the values equal the schema', () => {
  assert.equal(TICK_WORKER_LABEL, OPT_IN_LABEL);
  const schema = JSON.parse(readFileSync(join(ROOT, 'schemas', 'teamwain.config.schema.json'), 'utf8'));
  const prop = schema.properties.dispatch.properties.actions.properties.trigger;
  assert.equal(prop['x-default'], ACTIONS_DEFAULTS.trigger);
  assert.equal(ACTIONS_DEFAULTS.trigger, 'cron');
  assert.deepEqual(prop.enum, [...TICK_TRIGGERS]);
});

test('isWorkerTrigger: only in the actions mode with trigger worker', () => {
  assert.equal(isWorkerTrigger(cfg({ trigger: 'worker' })), true);
  assert.equal(isWorkerTrigger(cfg()), false);
  assert.equal(isWorkerTrigger({ dispatch: { mode: 'server', actions: { trigger: 'worker' } } }), false);
});

test('T71e2: the config schema accepts sessions-github-events copilot.relay (https origin) and refuses http / a path', () => {
  const base = starterConfig({ repo: 'o/r', owner: 'o', deploy: 'pages', sessions: 'claude-routines', dispatch: 'actions', repoRef: 'github.repository' });
  const withRelay = (relay) => parseProjectConfig({ ...base, adapterOptions: { ...(base.adapterOptions ?? {}), 'sessions-github-events': { provider: 'copilot', copilot: { relay } } } });
  assert.doesNotThrow(() => withRelay('https://w.example.com'));
  for (const bad of ['http://w.example.com', 'https://w.example.com/x', 'https://w.example.com?a=1', 'https://W.Example.com', 'https://w.example.com:443']) assert.throws(() => withRelay(bad), bad);
});

test('T71e2: `id-token: write` is rendered only with provider copilot + copilot.relay (default render has none)', () => {
  const withOpts = (o) => { const c = cfg(); return parseProjectConfig({ ...c, adapterOptions: { ...(c.adapterOptions ?? {}), 'sessions-github-events': o } }); };
  assert.doesNotMatch(tick(cfg()), /id-token|OIDC-RELAY/);
  assert.doesNotMatch(tick(withOpts({ provider: 'copilot' })), /id-token/);
  assert.doesNotMatch(tick(withOpts({ provider: 'claude', copilot: { relay: 'https://w.example.com' } })), /id-token/);
  const on = tick(withOpts({ provider: 'copilot', copilot: { relay: 'https://w.example.com' } }));
  assert.match(on, /^ {6}id-token: write$/m);
  assert.equal(on.replace(/ {6}# OIDC-RELAY-BEGIN[^\n]*\n {6}id-token: write\n {6}# OIDC-RELAY-END\n/, ''), tick(cfg()), 'the relay render differs from the default only by the grant block');
});
