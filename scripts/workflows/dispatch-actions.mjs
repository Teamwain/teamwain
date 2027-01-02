#!/usr/bin/env node
// scripts/workflows/dispatch-actions.mjs - the three steps of `teamwain-lib-dispatch-tick.yml` (run through `run-task dispatch-actions <prepare|tick|finish>`), T6c.
//   prepare: decides the mode of THIS run from the restored state (core/dispatch/actions-state.mjs), copies the state files to their configured paths, writes the mode / label mode / read token /
//            credentials files into RUNNER_TEMP (mode 600) and the marker `running` into the cache directory. The only step that sees the secrets TEAMWAIN_DISPATCH_ENV / TEAMWAIN_DISPATCH_GITHUB_TOKEN.
//   tick:    `teamwain dispatch tick` as a child process, unchanged; the credentials reach ONLY its environment, the paths of the run reach it through PATH_ENV.
//   finish:  copies the state files back into the cache directory and marks the marker `done` (the workflow then saves the cache). Without `done` the next run is shadow (fail closed).
// Exit: 0 ok, 1 error (configuration, missing secret), the exit code of the tick for `tick`. No network; the files of the run are 600, a symlink is never followed.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, utimesSync, writeFileSync, appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hasCopilotRelay } from '#core/init/workflows.mjs';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { ACTIONS_SECRETS, ACTIONS_TEMP, PATH_ENV, actionsValues, isActionsMode } from '#core/dispatch/actions-config.mjs';
import { CREDS_FILE, MARKER_FILE, STATE_KEYS, decideMode, judgeState, markerOf, parseDotenv } from '#core/dispatch/actions-state.mjs';
import { controlFile, ledgerFile, metricsFile, signStateFile, vetoLogFile, watchFile } from '#core/dispatch/ledger-path.mjs';
import { readJsonSafe, writeJsonAtomic } from '#core/dispatch/state-file.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const FILES = { ledger: ledgerFile, metrics: metricsFile, control: controlFile, signState: signStateFile, vetoLog: vetoLogFile, watch: watchFile };
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/** The directories of the run inside RUNNER_TEMP (`runDir` = mode / token / credentials files, `cacheDir` = what the workflow caches). */
export function dirsOf(env) {
  const temp = env.RUNNER_TEMP;
  if (typeof temp !== 'string' || !temp.startsWith('/')) throw new Error('RUNNER_TEMP is not set (this task runs only in a workflow)');
  return { runDir: join(temp, ACTIONS_TEMP.dir), cacheDir: join(temp, ACTIONS_TEMP.stateDir) };
}

/** Writes a 600 file (never over a symlink). */
function secretFile(file, text) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  if (existsSync(file) && lstatSync(file).isSymbolicLink()) throw new Error(`refusing to write over a symlink: ${file}`);
  writeFileSync(file, text, { mode: 0o600 });
}

/** Copies state files between their configured paths and the cache directory (a symlink on either side is refused); `missing` files are simply skipped. */
function copyState(paths, cacheDir, direction) {
  const copied = [];
  for (const k of STATE_KEYS) {
    const [from, to] = direction === 'in' ? [join(cacheDir, k), paths[k]] : [paths[k], join(cacheDir, k)];
    if (!existsSync(from)) continue;
    if (lstatSync(from).isSymbolicLink() || (existsSync(to) && lstatSync(to).isSymbolicLink())) throw new Error(`state file ${k}: a symlink is never followed`);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    copied.push(k);
  }
  return copied;
}

const maskLine = (v) => (v ? `::add-mask::${v}` : '');

export function prepare({ root, env, now = new Date(), write = console.log }) {
  const config = loadProjectConfig(root);
  if (!isActionsMode(config)) return fail(write, 'dispatch.mode is not `actions` in teamwain.config.json - the scheduled tick is not enabled for this project');
  if (!config.files?.dispatch) return fail(write, 'files.dispatch is not set (the Dispatcher has no data)');
  const v = actionsValues(config);
  const { runDir, cacheDir } = dirsOf(env);
  const paths = Object.fromEntries(STATE_KEYS.map((k) => [k, FILES[k](config, root)]));
  // 1. the trust in the restored state
  const marker = existsSync(cacheDir) ? readJsonSafe(join(cacheDir, MARKER_FILE)) : null;
  const judged = judgeState({ restored: existsSync(cacheDir), marker });
  const confirm = env.EVENT === 'workflow_dispatch' && env.CONFIRM_STATE === 'true';
  const cleanStart = env.GITHUB_RUN_NUMBER === '1' && (env.GITHUB_RUN_ATTEMPT ?? '1') === '1'; // T50d: the first run of the workflow ever has no state because nothing ran before
  const d = decideMode({ configured: v.mode, judged, confirm, cleanStart });
  if (existsSync(cacheDir)) copyState(paths, cacheDir, 'in');
  // 2. the secrets: the read token (own secret, else the workflow token) and the credentials of the sessions / notify adapters (the lines of the server file dispatch.env)
  const token = (env[ACTIONS_SECRETS.githubToken] || env.GITHUB_TOKEN || '').trim();
  if (!token) return fail(write, `no GitHub token (the secret ${ACTIONS_SECRETS.githubToken} or the workflow token)`);
  const rawEnv = env[ACTIONS_SECRETS.env] ?? '';
  const creds = parseDotenv(rawEnv);
  if (creds.problems.length) return fail(write, `${ACTIONS_SECRETS.env}: ${creds.problems.join('; ')}`);
  write(maskLine(token));
  for (const val of Object.values(creds.env)) write(maskLine(val));
  // 3. the files of the run (mode 600)
  secretFile(join(runDir, 'github-token'), token);
  secretFile(join(runDir, 'mode'), d.mode);
  secretFile(join(runDir, 'label-mode'), d.mode === 'live' && v.labelMode === 'live' ? 'live' : 'shadow');
  secretFile(join(runDir, 'dispatch.env'), `${Object.entries(creds.env).map(([k, x]) => `${k}=${x}`).join('\n')}\n`);
  // the mtime of the credentials file = when they last CHANGED (a fix of a Routine token unblocks a Routine after 400/401/403/404, like the mtime of dispatch.env on the server)
  const sha = sha256(rawEnv);
  const prev = existsSync(cacheDir) ? readJsonSafe(join(cacheDir, CREDS_FILE)) : null;
  const since = prev?.sha === sha && Number.isFinite(Date.parse(prev.since)) ? new Date(prev.since) : now;
  utimesSync(join(runDir, 'dispatch.env'), since, since);
  mkdirSync(cacheDir, { recursive: true });
  writeJsonAtomic(join(cacheDir, CREDS_FILE), { sha, since: since.toISOString() });
  writeJsonAtomic(join(cacheDir, MARKER_FILE), markerOf({ phase: 'running', status: d.status, runId: `${env.GITHUB_RUN_ID ?? ''}-${env.GITHUB_RUN_ATTEMPT ?? ''}`, now }));
  // 4. the report
  const line = `dispatch (actions): configured ${v.mode}, state ${judged}, this run ${d.mode}${d.reason ? ` - ${d.reason}` : ''}`;
  write(line);
  if (d.status !== 'ok') write(`::warning::${line}. Nothing is started until a person runs the workflow by hand with confirm_state=true.`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### Dispatcher (actions)\n\n- configured mode: \`${v.mode}\`\n- state: \`${judged}\`\n- this run: \`${d.mode}\`${d.reason ? ` (${d.reason})` : ''}\n`);
  return 0;
}

// T71e2: the two variables of the job's OIDC endpoint (they exist only with `id-token: write`); the Copilot relay adapter requests a token with them. They are not a credential by themselves: the request token is short-lived and audience-bound.
export const OIDC_ENV = ['ACTIONS_ID_TOKEN_REQUEST_URL', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN'];
const oidcEnv = (env) => Object.fromEntries(OIDC_ENV.filter((k) => env[k]).map((k) => [k, env[k]]));

export function tick({ root, env, spawn = spawnSync, write = console.log }) {
  const { runDir } = dirsOf(env);
  const rawEnv = readFileSync(join(runDir, 'dispatch.env'), 'utf8');
  const relay = hasCopilotRelay(loadProjectConfig(root)); // the OIDC variables reach the tick only for a project that uses the Copilot relay (T71e2)
  const child = {
    PATH: env.PATH, HOME: env.HOME, TMPDIR: env.RUNNER_TEMP, LANG: env.LANG, TZ: env.TZ, // allow-list: nothing else of the runner environment reaches the tick (no GITHUB_TOKEN, no secret of the workflow)
    ...(relay ? oidcEnv(env) : {}),
    ...parseDotenv(rawEnv).env,
    TEAMWAIN_PROJECT_ROOT: root,
    [PATH_ENV.mode]: join(runDir, 'mode'), [PATH_ENV.labelMode]: join(runDir, 'label-mode'), [PATH_ENV.githubToken]: join(runDir, 'github-token'), [PATH_ENV.secretsFile]: join(runDir, 'dispatch.env'),
  };
  for (const k of Object.keys(child)) if (child[k] === undefined) delete child[k];
  const r = spawn(process.execPath, [join(REPO_ROOT, 'bin', 'teamwain.mjs'), 'dispatch', 'tick', '--dir', root], { env: child, stdio: 'inherit' });
  if (r.status === null || r.status === undefined) { write(`dispatch tick did not finish (${r.signal ?? r.error?.code ?? 'unknown'})`); return 1; }
  return r.status;
}

export function finish({ root, env, now = new Date(), write = console.log }) {
  const config = loadProjectConfig(root);
  const { cacheDir } = dirsOf(env);
  const marker = readJsonSafe(join(cacheDir, MARKER_FILE));
  if (!marker || marker.phase !== 'running') return fail(write, 'no `running` marker - prepare did not run, the state is not saved');
  const paths = Object.fromEntries(STATE_KEYS.map((k) => [k, FILES[k](config, root)]));
  const copied = copyState(paths, cacheDir, 'out');
  writeJsonAtomic(join(cacheDir, MARKER_FILE), markerOf({ phase: 'done', status: marker.status, runId: marker.runId, startedAt: marker.startedAt, now }));
  write(`dispatch (actions): state saved (${copied.join(', ') || 'no state file yet'}), status ${marker.status}`);
  return 0;
}

function fail(write, msg) { write(`dispatch (actions): ${msg}`); return 1; }

export async function main(argv = process.argv.slice(2), { env = process.env, write = console.log } = {}) {
  const root = projectRoot(env);
  try {
    if (argv[0] === 'prepare') return prepare({ root, env, write });
    if (argv[0] === 'tick') return tick({ root, env, write });
    if (argv[0] === 'finish') return finish({ root, env, write });
  } catch (e) { write(`dispatch (actions): ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`); return 1; }
  write('usage: dispatch-actions <prepare|tick|finish>');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
