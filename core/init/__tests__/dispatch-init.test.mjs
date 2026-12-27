// `teamwain init --dispatch actions|server|manual` (T6c): the config carries `dispatch.mode`, the scheduled caller is rendered only for `actions` with the Dispatcher data, the two tickers exclude each other.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseProjectConfig } from '#core/config/index.mjs';
import { buildPlan } from '../plan.mjs';
import { runInit, starterConfig } from '../init.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

const plan = (dispatch, patch = (c) => c) => buildPlan(parseProjectConfig(patch(starterConfig({ repo: 'acme/demo', deploy: 'none', dispatch }))), { vars: { teamwainDir: '/srv/pin' }, ref: 'v0.1.0' });
const withData = (c) => ({ ...c, files: { ...c.files, dispatch: 'dispatch.json' } });
const withoutData = (c) => { const { dispatch, ...files } = c.files; void dispatch; return { ...c, files }; }; // T6e: init now writes files.dispatch itself
const CALLER = '.github/workflows/dispatch-tick.yml';

describe('init --dispatch', () => {
  test('actions: the config holds only `dispatch.mode`, no server section, no server templates', () => {
    const dir = tmp();
    const r = initIn(dir, '--dispatch', 'actions');
    assert.equal(r.code, 0, r.lines.join('\n'));
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    assert.deepEqual(cfg.dispatch, { mode: 'actions' });
    assert.equal(cfg.server, undefined);
    assert.ok(!tree(dir).some((f) => f.startsWith('deploy/server/')));
    assert.match(r.lines.join('\n'), /confirm_state=true/);
  });
  test('the scheduled caller needs the Dispatcher data (without files.dispatch it is not rendered), then it carries the cron and the environment', () => {
    assert.ok(!plan('actions', withoutData).files.some((f) => f.path === CALLER));
    assert.ok(plan('actions').files.some((f) => f.path === CALLER), 'T6e: a fresh `init --dispatch actions` renders the caller at once');
    const f = plan('actions', withData).files.find((x) => x.path === CALLER);
    assert.ok(f);
    assert.match(f.text, /- cron: '\*\/15 \* \* \* \*'/);
    assert.match(f.text, /dispatch-environment: 'teamwain-dispatch'/);
    assert.doesNotMatch(f.text, /__[A-Z_]+__/);
    const custom = plan('actions', (c) => withData({ ...c, dispatch: { mode: 'actions', actions: { cron: '7,37 * * * *', environment: 'my-env' } } })).files.find((x) => x.path === CALLER);
    assert.match(custom.text, /- cron: '7,37 \* \* \* \*'/);
    assert.match(custom.text, /dispatch-environment: 'my-env'/);
  });
  test('server / manual / no flag render no caller', () => {
    for (const d of ['server', 'manual', undefined]) assert.ok(!plan(d, withData).files.some((f) => f.path === CALLER), String(d));
  });
  test('server implies the `server` section; actions with --server / --release-timer / --pulse is refused before anything is written', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--dispatch', 'server').code, 0);
    assert.deepEqual(JSON.parse(read(dir, 'teamwain.config.json')).server, {});
    for (const extra of ['--server', '--release-timer', '--pulse']) {
      const d = tmp();
      const r = runInit({ dir: d, repo: 'acme/demo', teamwainDir: '/srv/pin', dispatch: 'actions', server: extra === '--server', releaseTimer: extra === '--release-timer', pulse: extra === '--pulse' });
      assert.equal(r.code, 2, extra);
      assert.deepEqual(tree(d), [], extra);
    }
  });
  test('an unknown value is refused (the CLI too)', () => {
    assert.equal(runInit({ dir: tmp(), repo: 'acme/demo', dispatch: 'cron' }).code, 2);
    assert.equal(initIn(tmp(), '--dispatch', 'cron').code, 2);
  });
  test('sync --check is clean after init --dispatch actions', () => {
    const dir = tmp();
    initIn(dir, '--dispatch', 'actions');
    const s = cli('sync', '--dir', dir, '--check');
    assert.equal(s.code, 0, s.lines.join('\n'));
  });
});
