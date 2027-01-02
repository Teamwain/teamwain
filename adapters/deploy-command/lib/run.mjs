// Runner of the deploy adapter `command` (T5d): validates the config and runs the configured argv WITHOUT a shell. Called by the workflow through the task `deploy-command`.
//   node adapters/deploy-command/bin/deploy-command.mjs --which=check|build|deploy|smoke|rollback [--config=teamwain.config.json] [--github-output]
// The deploy token arrives ONLY in TEAMWAIN_DEPLOY_TOKEN of the step `deploy` / `rollback` (an environment secret) and is handed to the child under the configured name `tokenEnv`;
// the build step never has it. Exit: 0 = done, 1 = the command / smoke failed (or a rollback was asked for and is not available), 2 = usage or config.
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { OPTIONS_KEY, SMOKE_ATTEMPTS, SMOKE_EXPECT_STATUS, SMOKE_PAUSE_S, SMOKE_TIMEOUT_MS, resolveOptions } from './options.mjs';

export const WHICH = Object.freeze(['check', 'build', 'deploy', 'smoke', 'rollback']);
export const TOKEN_VAR = 'TEAMWAIN_DEPLOY_TOKEN';
const value = (argv, k) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const short = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 200);

/** Environment of a child: the parent's, without the carrier variable; the plain `env` of the config; the token under `tokenEnv` only when asked for. */
export function childEnv(o, parent, { withToken }) {
  const env = { ...parent, ...o.env };
  delete env[TOKEN_VAR];
  if (o.tokenEnv) delete env[o.tokenEnv];
  if (withToken && o.tokenEnv) env[o.tokenEnv] = parent[TOKEN_VAR];
  return env;
}

export async function smoke(o, { fetchImpl, log, err, sleep }) {
  for (let i = 1; i <= SMOKE_ATTEMPTS; i += 1) {
    let status = 'no answer';
    try { status = (await fetchImpl(o.smokeUrl, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(SMOKE_TIMEOUT_MS) })).status; } catch (e) { status = `error ${short(e).slice(0, 60)}`; }
    if (status === SMOKE_EXPECT_STATUS) { log(`deploy-command: smoke ok (HTTP ${status}, attempt ${i}).`); return 0; }
    err(`deploy-command: smoke attempt ${i}/${SMOKE_ATTEMPTS}: ${status} (expected ${SMOKE_EXPECT_STATUS}, no redirect).`);
    if (i < SMOKE_ATTEMPTS) await sleep(SMOKE_PAUSE_S * 1000);
  }
  return 1;
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const { env = process.env, log = console.log, err = console.error, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    run = (cmd, args, cwd, childEnvironment) => spawnSync(cmd, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], env: childEnvironment }) } = io;
  const which = value(argv, 'which');
  if (!WHICH.includes(which)) { err(`deploy-command: --which=${WHICH.join('|')} is required`); return 2; }
  let o;
  let root;
  try {
    const file = resolve(value(argv, 'config') ?? 'teamwain.config.json');
    root = dirname(file);
    o = resolveOptions({ root, config: parseProjectConfig(JSON.parse(readFileSync(file, 'utf8'))) });
  } catch (e) { err(`deploy-command: ${short(e)}`); return 2; }
  const needsToken = which === 'deploy' || which === 'rollback';
  if (needsToken && o.tokenEnv && !env[TOKEN_VAR]) { err(`deploy-command: ${which} needs the deploy token in ${TOKEN_VAR} (an environment secret of the job; the name of the secret is adapterOptions.${OPTIONS_KEY}.tokenSecret).`); return 1; }
  if (which === 'check') {
    const facts = { unit: o.unitName, 'has-build': String(Boolean(o.buildCommand)), 'has-smoke': String(Boolean(o.smokeUrl)), 'has-rollback': String(Boolean(o.rollbackCommand)) };
    log(`deploy-command: unit ${o.unitName}; build ${o.buildCommand ? o.buildCommand.join(' ') : '(none)'}; deploy ${o.deployCommand.join(' ')}; smoke ${o.smokeUrl ?? '(none)'}; rollback ${o.rollbackCommand ? o.rollbackCommand.join(' ') : '(not available)'}`);
    if (argv.includes('--github-output') && env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${Object.entries(facts).map(([k, v]) => `${k}=${v}`).join('\n')}\n`);
    return 0;
  }
  if (which === 'smoke') {
    if (!o.smokeUrl) { log('deploy-command: no smokeUrl configured - smoke skipped.'); return 0; }
    return smoke(o, { fetchImpl, log, err, sleep });
  }
  const cmd = { build: o.buildCommand, deploy: o.deployCommand, rollback: o.rollbackCommand }[which];
  if (!cmd) {
    if (which === 'rollback') { err('deploy-command: rollback is not available (no rollbackCommand) - fail closed.'); return 1; }
    log(`deploy-command: no ${which} command configured - step skipped.`); return 0;
  }
  log(`deploy-command: ${which}: ${cmd[0]} (${cmd.length - 1} argument(s))`);
  const r = run(cmd[0], cmd.slice(1), root, childEnv(o, env, { withToken: needsToken }));
  if (r.error || r.status !== 0) { err(`deploy-command: ${which} failed (${r.error ? r.error.code ?? 'start error' : `exit ${r.status}`}).`); return 1; }
  return 0;
}
