// T6c: scripts/workflows/dispatch-actions.mjs (prepare / tick / finish) against a temporary project and a temporary RUNNER_TEMP: the state between two runs, fail closed, the files of the run, the environment of the tick. No network, no real tick.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACTIONS_SECRETS, PATH_ENV } from '#core/dispatch/actions-config.mjs';
import { finish, prepare, tick } from '../dispatch-actions.mjs';

const mk = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-dispatch-actions-')));
const config = (actions = { mode: 'live', labelMode: 'live' }) => ({ schemaVersion: 1, project: { repo: 'acme/demo' }, trust: { actors: ['acme'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' }, files: { dispatch: 'dispatch.json' }, dispatch: { mode: 'actions', actions } });
const project = (cfg = config()) => { const root = mk(); writeFileSync(join(root, 'teamwain.config.json'), JSON.stringify(cfg)); return root; };
const NOW = new Date('2026-12-10T10:00:00Z');
const envOf = (temp, extra = {}) => ({ RUNNER_TEMP: temp, GITHUB_TOKEN: 'ghs_workflowtoken', GITHUB_RUN_ID: '11', GITHUB_RUN_ATTEMPT: '1', EVENT: 'schedule', CONFIRM_STATE: 'false', [ACTIONS_SECRETS.env]: 'ROUTINE_TOKEN=sk-ant-secret\nROUTINE_ID=trig_1', ...extra });
const logger = () => { const lines = []; return { lines, write: (s) => lines.push(String(s)) }; };
const modeOf = (temp) => readFileSync(join(temp, 'teamwain-dispatch', 'mode'), 'utf8');
const markerOf = (temp) => JSON.parse(readFileSync(join(temp, 'teamwain-dispatch-state', 'marker.json'), 'utf8'));
const stateFile = (root) => join(root, '.teamwain', 'state', 'dispatch-ledger.jsonl');
/** one whole run: prepare -> (the tick writes a ledger row) -> finish; `cacheFrom` = the cache directory of the previous run (what actions/cache restores), null = a miss. */
function run(root, temp, { cacheFrom = null, env = {}, now = NOW, row = null } = {}) {
  if (cacheFrom) { rmSync(join(temp, 'teamwain-dispatch-state'), { recursive: true, force: true }); mkdirSync(join(temp, 'teamwain-dispatch-state'), { recursive: true }); for (const f of ['marker.json', 'creds.json', 'ledger']) if (existsSync(join(cacheFrom, f))) writeFileSync(join(temp, 'teamwain-dispatch-state', f), readFileSync(join(cacheFrom, f))); }
  const l = logger();
  const code = prepare({ root, env: envOf(temp, env), now, write: l.write });
  if (code === 0 && row) { mkdirSync(join(root, '.teamwain', 'state'), { recursive: true }); writeFileSync(stateFile(root), `${row}\n`, { flag: 'a' }); }
  const f = code === 0 ? finish({ root, env: envOf(temp, env), now, write: l.write }) : null;
  return { code, finishCode: f, lines: l.lines };
}
const copyCache = (temp) => { const d = mk(); for (const f of ['marker.json', 'creds.json', 'ledger']) if (existsSync(join(temp, 'teamwain-dispatch-state', f))) writeFileSync(join(d, f), readFileSync(join(temp, 'teamwain-dispatch-state', f))); return d; };

describe('prepare: the mode of this run', () => {
  test('no saved state = shadow even with mode live; a warning says what to do', () => {
    const root = project(); const temp = mk();
    const r = run(root, temp);
    assert.deepEqual([r.code, r.finishCode], [0, 0]);
    assert.equal(modeOf(temp), 'shadow');
    assert.equal(readFileSync(join(temp, 'teamwain-dispatch', 'label-mode'), 'utf8'), 'shadow');
    assert.match(r.lines.join('\n'), /::warning::.*confirm_state=true/);
    assert.equal(markerOf(temp).status, 'unconfirmed');
  });
  test('T50d: the very first run of the workflow (run number 1, first attempt, no cache) is a clean start = live without confirm_state; run 2 or a re-run attempt is not', () => {
    const first = run(project(), mk(), { env: { GITHUB_RUN_NUMBER: '1' } });
    assert.equal(first.code, 0);
    assert.doesNotMatch(first.lines.join('\n'), /::warning::/);
    assert.match(first.lines.join('\n'), /clean start/);
    const temp = mk();
    run(project(), temp, { env: { GITHUB_RUN_NUMBER: '1' } });
    assert.equal(modeOf(temp), 'live');
    assert.equal(markerOf(temp).status, 'ok');
    for (const env of [{ GITHUB_RUN_NUMBER: '2' }, { GITHUB_RUN_NUMBER: '1', GITHUB_RUN_ATTEMPT: '2' }, {}]) {
      const t = mk();
      run(project(), t, { env });
      assert.equal(modeOf(t), 'shadow', JSON.stringify(env));
    }
  });
  test('an unconfirmed state stays shadow on the next run; only a manual run with confirm_state makes it live', () => {
    const root = project(); const temp = mk();
    run(root, temp);
    const second = run(root, temp, { cacheFrom: copyCache(temp) });
    assert.equal(second.code, 0); assert.equal(modeOf(temp), 'shadow');
    const scheduledConfirm = run(root, temp, { cacheFrom: copyCache(temp), env: { CONFIRM_STATE: 'true', EVENT: 'schedule' } });
    assert.equal(scheduledConfirm.code, 0); assert.equal(modeOf(temp), 'shadow', 'a schedule can never confirm');
    const confirmed = run(root, temp, { cacheFrom: copyCache(temp), env: { CONFIRM_STATE: 'true', EVENT: 'workflow_dispatch' } });
    assert.equal(confirmed.code, 0); assert.equal(modeOf(temp), 'live');
    assert.equal(readFileSync(join(temp, 'teamwain-dispatch', 'label-mode'), 'utf8'), 'live');
    const after = run(root, temp, { cacheFrom: copyCache(temp) });
    assert.equal(after.code, 0); assert.equal(modeOf(temp), 'live', 'a confirmed and cleanly saved state stays live');
  });
  test('a run that did not finish (marker still running) = the next run is shadow again', () => {
    const root = project(); const temp = mk();
    run(root, temp, { env: { CONFIRM_STATE: 'true', EVENT: 'workflow_dispatch' } });
    const dead = mk(); // the cache entry of a run that died after `pre`: prepare wrote `running`, finish never ran
    writeFileSync(join(dead, 'marker.json'), JSON.stringify({ ...markerOf(temp), phase: 'running' }));
    run(root, temp, { cacheFrom: dead });
    assert.equal(modeOf(temp), 'shadow');
    assert.equal(markerOf(temp).status, 'unconfirmed');
  });
  test('configured shadow stays shadow even for a confirmed state', () => {
    const root = project(config({ mode: 'shadow' })); const temp = mk();
    run(root, temp, { env: { CONFIRM_STATE: 'true', EVENT: 'workflow_dispatch' } });
    assert.equal(modeOf(temp), 'shadow'); assert.equal(markerOf(temp).status, 'ok');
  });
  test('the ledger comes back to its configured path and is saved again', () => {
    const root = project(); const temp = mk();
    const first = run(root, temp, { row: '{"ts":"2026-12-10T10:00:00.000Z","key":"k"}' });
    assert.equal(first.finishCode, 0);
    assert.ok(existsSync(join(temp, 'teamwain-dispatch-state', 'ledger')));
    rmSync(join(root, '.teamwain'), { recursive: true });
    run(root, temp, { cacheFrom: copyCache(temp) });
    assert.match(readFileSync(stateFile(root), 'utf8'), /"key":"k"/);
  });
});

describe('prepare: the secrets and the files of the run', () => {
  test('the files are 600 and hold the token and the credentials; the mtime of the credentials moves only when they change', () => {
    const root = project(); const temp = mk();
    run(root, temp);
    for (const f of ['github-token', 'mode', 'label-mode', 'dispatch.env']) assert.equal(statSync(join(temp, 'teamwain-dispatch', f)).mode & 0o777, 0o600, f);
    assert.equal(readFileSync(join(temp, 'teamwain-dispatch', 'github-token'), 'utf8'), 'ghs_workflowtoken');
    const t1 = statSync(join(temp, 'teamwain-dispatch', 'dispatch.env')).mtime.toISOString();
    assert.equal(t1, NOW.toISOString());
    run(root, temp, { cacheFrom: copyCache(temp), now: new Date('2026-12-10T10:15:00Z') });
    assert.equal(statSync(join(temp, 'teamwain-dispatch', 'dispatch.env')).mtime.toISOString(), t1, 'same credentials = same mtime');
    run(root, temp, { cacheFrom: copyCache(temp), now: new Date('2026-12-10T10:30:00Z'), env: { [ACTIONS_SECRETS.env]: 'ROUTINE_TOKEN=sk-ant-NEW' } });
    assert.equal(statSync(join(temp, 'teamwain-dispatch', 'dispatch.env')).mtime.toISOString(), '2026-12-10T10:30:00.000Z', 'changed credentials = new mtime (unblocks a Routine after a 401)');
  });
  test('the own token secret wins over the workflow token; no token at all = exit 1', () => {
    const root = project(); const temp = mk();
    run(root, temp, { env: { [ACTIONS_SECRETS.githubToken]: 'ghp_ownpat' } });
    assert.equal(readFileSync(join(temp, 'teamwain-dispatch', 'github-token'), 'utf8'), 'ghp_ownpat');
    const l = logger();
    assert.equal(prepare({ root, env: envOf(temp, { GITHUB_TOKEN: '' }), now: NOW, write: l.write }), 1);
    assert.match(l.lines.join('\n'), /no GitHub token/);
  });
  test('values are masked and never printed; a bad line = exit 1 without a value', () => {
    const root = project(); const temp = mk();
    const l = logger();
    assert.equal(prepare({ root, env: envOf(temp), now: NOW, write: l.write }), 0);
    assert.ok(l.lines.includes('::add-mask::sk-ant-secret') && l.lines.includes('::add-mask::ghs_workflowtoken'));
    assert.doesNotMatch(l.lines.filter((x) => !x.startsWith('::add-mask::')).join('\n'), /sk-ant-secret|ghs_workflowtoken/);
    const bad = logger();
    assert.equal(prepare({ root, env: envOf(temp, { [ACTIONS_SECRETS.env]: 'NODE_OPTIONS=--require /x/SECRETPAYLOAD' }), now: NOW, write: bad.write }), 1);
    assert.doesNotMatch(bad.lines.join('\n'), /SECRETPAYLOAD/);
  });
  test('refuses another mode, a project without Dispatcher data and a missing RUNNER_TEMP', () => {
    const temp = mk();
    const manual = project({ ...config(), dispatch: { mode: 'manual' } });
    assert.equal(prepare({ root: manual, env: envOf(temp), now: NOW, write: () => {} }), 1);
    const noData = config(); delete noData.files.dispatch;
    assert.equal(prepare({ root: project(noData), env: envOf(temp), now: NOW, write: () => {} }), 1);
    assert.throws(() => prepare({ root: project(), env: { ...envOf(temp), RUNNER_TEMP: undefined }, now: NOW, write: () => {} }), /RUNNER_TEMP/);
  });
  test('a symlink at a state path is never followed', () => {
    const root = project(); const temp = mk();
    run(root, temp, { row: '{"ts":"2026-12-10T10:00:00.000Z","key":"k"}' });
    const cache = copyCache(temp);
    const victim = join(mk(), 'victim'); writeFileSync(victim, 'untouched');
    rmSync(stateFile(root)); symlinkSync(victim, stateFile(root));
    assert.throws(() => run(root, temp, { cacheFrom: cache }), /symlink/);
    assert.equal(readFileSync(victim, 'utf8'), 'untouched');
    assert.ok(lstatSync(stateFile(root)).isSymbolicLink());
  });
});

describe('tick: the environment of the child', () => {
  test('only an allow-list of the runner environment + the credentials + the path variables; the exit code is passed on', () => {
    const root = project(); const temp = mk();
    run(root, temp);
    let seen;
    const code = tick({ root, env: { ...envOf(temp), PATH: '/usr/bin', HOME: '/home/runner', NODE_OPTIONS: '--inspect', [ACTIONS_SECRETS.githubToken]: 'ghp_leak' }, write: () => {}, spawn: (cmd, args, o) => { seen = { cmd, args, env: o.env }; return { status: 3 }; } });
    assert.equal(code, 3);
    assert.deepEqual(seen.args.slice(1), ['dispatch', 'tick', '--dir', root]);
    assert.match(seen.args[0], /bin\/teamwain\.mjs$/);
    assert.equal(seen.env.ROUTINE_TOKEN, 'sk-ant-secret');
    assert.equal(seen.env.TEAMWAIN_PROJECT_ROOT, root);
    for (const [k, name] of Object.entries(PATH_ENV)) assert.ok(seen.env[name].startsWith(join(temp, 'teamwain-dispatch')), k);
    for (const k of ['GITHUB_TOKEN', 'NODE_OPTIONS', ACTIONS_SECRETS.githubToken, ACTIONS_SECRETS.env, 'GITHUB_RUN_ID']) assert.equal(seen.env[k], undefined, k);
    assert.equal(seen.env.PATH, '/usr/bin');
  });
  test('T71e2: the two OIDC variables reach the child only with the Copilot relay in the config (never without it, even when set in env); GITHUB_TOKEN never does', () => {
    const relayCfg = { ...config(), adapterOptions: { 'sessions-github-events': { provider: 'copilot', copilot: { relay: 'https://w.example.com' } } } };
    const oidc = { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://o/t?a=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'rt' };
    const goWith = (cfg, extra) => { const root = project(cfg); const temp = mk(); run(root, temp); let seen; tick({ root, env: { ...envOf(temp), GITHUB_TOKEN: 'ghs_x', ...extra }, write: () => {}, spawn: (c, a, o) => { seen = o.env; return { status: 0 }; } }); return seen; };
    const on = goWith(relayCfg, oidc);
    assert.equal(on.ACTIONS_ID_TOKEN_REQUEST_URL, 'https://o/t?a=1'); assert.equal(on.ACTIONS_ID_TOKEN_REQUEST_TOKEN, 'rt'); assert.equal(on.GITHUB_TOKEN, undefined);
    const unset = goWith(relayCfg, {});
    assert.ok(!('ACTIONS_ID_TOKEN_REQUEST_URL' in unset) && !('ACTIONS_ID_TOKEN_REQUEST_TOKEN' in unset));
    for (const cfg of [config(), { ...config(), adapterOptions: { 'sessions-github-events': { provider: 'copilot' } } }, { ...config(), adapterOptions: { 'sessions-github-events': { provider: 'claude', copilot: { relay: 'https://w.example.com' } } } }]) {
      const off = goWith(cfg, oidc);
      assert.ok(!('ACTIONS_ID_TOKEN_REQUEST_URL' in off) && !('ACTIONS_ID_TOKEN_REQUEST_TOKEN' in off));
    }
  });
  test('a child killed by a signal is exit 1 (never a silent success)', () => {
    const root = project(); const temp = mk();
    run(root, temp);
    assert.equal(tick({ root, env: envOf(temp), write: () => {}, spawn: () => ({ status: null, signal: 'SIGKILL' }) }), 1);
  });
});

describe('finish', () => {
  test('without a running marker nothing is saved (exit 1)', () => {
    const root = project(); const temp = mk();
    mkdirSync(join(temp, 'teamwain-dispatch-state'), { recursive: true });
    const l = logger();
    assert.equal(finish({ root, env: envOf(temp), now: NOW, write: l.write }), 1);
    assert.match(l.lines.join('\n'), /no `running` marker/);
  });
  test('marks done, keeps the status and the start time', () => {
    const root = project(); const temp = mk();
    run(root, temp);
    const m = markerOf(temp);
    assert.deepEqual([m.phase, m.status, typeof m.savedAt], ['done', 'unconfirmed', 'string']);
  });
});
