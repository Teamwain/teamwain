// Project data and adapters of the Dispatcher loop (T2l5, new in the port). Upstream read `deploy/*.json` relative to its own code (`new URL('../../deploy/…')`) and the server paths
// from `deploy/dispatch.json › paths`; here every file comes from the project (`teamwain.config.json › files.*`, the project root = TEAMWAIN_PROJECT_ROOT / cwd) and the
// server paths (mode file, read token, label mode file) from `dispatch › paths` (absolute, validated here). Nothing in this file talks to the network.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProjectConfig, loadProjectFile, projectRoot } from '#core/config/index.mjs';
import { loadDispatchConfig } from '#core/config/dispatch.mjs';
import { normalizeRiskB } from '#core/config/risk-b.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { loadReleaseLabels, loadWorkQueue } from '#core/queue/prompt-issue.mjs';
import { ADAPTERS_DIR } from '#core/adapters/load.mjs';
import { assertNotifyAdapter, assertSessionsAdapter, probeNotifyAdapter, probeSessionsAdapter } from '#core/adapters/contract.mjs';
import { DEFAULT_TIME_ZONE } from '#core/train/window.mjs';
import { PATH_ENV } from './actions-config.mjs';
import { perPersonProblem } from './per-person.mjs';
import { controlFile, ledgerFile, metricsFile, signStateFile, vetoLogFile, watchFile } from './ledger-path.mjs';

const ABS_PATH = /^\/[A-Za-z0-9_./-]+$/;
const PATH_KEYS = ['mode', 'githubToken', 'labelMode', 'secretsFile'];
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

/** Server paths of `dispatch.paths`: only the known keys, each an absolute path without `..`. Missing keys stay undefined (the callers fail closed). Throws on an invalid value. */
export function serverPaths(raw) {
  const given = raw === undefined ? {} : raw;
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new Error('dispatch config: paths must be an object');
  for (const k of Object.keys(given)) if (!PATH_KEYS.includes(k)) throw new Error(`dispatch config: paths.${k} is not a known key (${PATH_KEYS.join(', ')})`);
  const out = {};
  for (const k of PATH_KEYS) {
    if (given[k] === undefined) continue;
    if (typeof given[k] !== 'string' || !ABS_PATH.test(given[k]) || given[k].includes('..')) throw new Error(`dispatch config: paths.${k} must be an absolute path without ..`);
    out[k] = given[k];
  }
  return out;
}

/** T6c: server paths given by the environment of the run (`PATH_ENV`; the Actions mode has no fixed absolute path); a set variable wins over the project's `dispatch.paths`, an empty one is ignored. Validated by serverPaths like any path. */
export const envPaths = (env) => Object.fromEntries(Object.entries(PATH_ENV).flatMap(([k, name]) => (typeof env?.[name] === 'string' && env[name] !== '' ? [[k, env[name]]] : [])));

/** Everything the loop reads from the project, once per run. `over` = test overrides of single parts (`over.env` = the environment the path variables are read from). */
export function loadDispatcherContext(root = projectRoot(), over = {}) {
  const config = over.config ?? loadProjectConfig(root);
  const raw = over.dispatch ?? loadDispatchConfig(root);
  const cfg = { ...raw, repo: config.project.repo }; // the repo of the loop = project.repo (upstream: dispatch.json › repo)
  const releaseTrain = over.releaseTrain ?? loadProjectFile('releaseTrain', root);
  const train = { ...releaseTrain, trust: releaseTrain.trust ?? { actors: config.trust?.actors ?? [] }, riskB: normalizeRiskB(releaseTrain) };
  let runtimeSa = null; // unreadable / not configured = null → the veto plan is false (fail closed)
  if (config.files.runtimeSa) { try { runtimeSa = over.runtimeSa ?? loadProjectFile('runtimeSa', root); } catch { runtimeSa = null; } }
  const repair = over.repair ?? loadProjectFile('prRepair', root);
  const wq = over.wq ?? loadWorkQueue(root);
  const perPerson = perPersonProblem(wq.limits); // T8i: an invalid cap is a configuration error, never silently "no cap"
  if (perPerson) throw new Error(`work queue config: ${perPerson}`);
  return {
    root, config, cfg, train, runtimeSa, repair,
    wq, releaseLabels: over.releaseLabels ?? loadReleaseLabels(root), riskCfg: over.riskCfg ?? loadRisk(root),
    actors: config.trust?.actors ?? [], trust: config.trust ?? { actors: [] }, sessionBots: config.trust?.sessionBots ?? [], names: config.names ?? null, timeZone: config.project.timezone ?? DEFAULT_TIME_ZONE, defaultBranch: config.project.defaultBranch,
    needsHumanLabel: repair?.labels?.needsHuman, paths: serverPaths({ ...(raw.paths ?? {}), ...envPaths(over.env ?? process.env) }),
    files: { ledger: ledgerFile(config, root), metrics: metricsFile(config, root), control: controlFile(config, root), signState: signStateFile(config, root), vetoLog: vetoLogFile(config, root), watch: watchFile(config, root) },
  };
}

async function loadOne(type, name, config, assertFn, probeFn, dir) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw new Error(`adapters.${type}: invalid adapter name ${JSON.stringify(name)}`);
  const mod = await import(pathToFileURL(resolve(dir, `${type}-${name}`, 'index.mjs')).href);
  const adapter = assertFn(typeof mod.create === 'function' ? mod.create(config) : mod.default, name);
  await probeFn(adapter);
  return adapter;
}

/** The two adapters the loop uses (notify: messages, optional poll; sessions: /fire). Other adapter types are not loaded (a deploy adapter is not needed by a tick). Fail closed on any problem. */
export async function loadLoopAdapters(config, { dir = ADAPTERS_DIR, accounts = [] } = {}) {
  const main = config.adapters?.sessions ?? 'none';
  const sessionsBy = { [main]: await loadOne('sessions', main, config, assertSessionsAdapter, probeSessionsAdapter, dir) };
  for (const a of accounts) if (!(a.adapter in sessionsBy)) sessionsBy[a.adapter] = await loadOne('sessions', a.adapter, config, assertSessionsAdapter, probeSessionsAdapter, dir); // T8i: one adapter per distinct account adapter
  return {
    notify: await loadOne('notify', config.adapters?.notify ?? 'console', config, assertNotifyAdapter, probeNotifyAdapter, dir),
    sessions: sessionsBy[main],
    sessionsBy,
  };
}

/**
 * Readiness probe for the sessions adapter in use: `(routine) => { error } | { ok-ish }` or undefined when the adapter cannot tell.
 * `none` = nothing can be started (every Routine "not ready"). Any other adapter is judged by the SHAPE of its own options module
 * (`adapters/sessions-<name>/lib/options.mjs`, no list of adapter names here): `readRoutineSecret` (ids + tokens per role, `claude-routines`)
 * or `dispatchTokenEnv` / `assignTokenEnv` (one token, `codex` / `github-copilot`). Only NAMES of environment variables reach a message, never a value.
 */
export async function sessionsCheck(config, env = process.env, { adapter, secretEnv } = {}) {
  const name = adapter ?? config.adapters?.sessions ?? 'none'; // T8i: an account names its own adapter and the environment variable of its credential
  if (name === 'none') return () => ({ error: 'adapters.sessions is none - nothing can be started' });
  if (typeof name !== 'string' || !NAME_RE.test(name)) return undefined;
  let mod;
  try { mod = await import(`#adapters/sessions-${name}/lib/options.mjs`); } catch { return undefined; }
  if (typeof mod.readOptions !== 'function') return undefined;
  let options;
  try { options = mod.readOptions({ config, ...(secretEnv ? { secretEnv } : {}) }); } catch (err) { return () => ({ error: String(err?.message ?? err) }); }
  if (typeof mod.readRoutineSecret === 'function') return (routine) => mod.readRoutineSecret(options, routine, env);
  const tokenEnv = options.dispatchTokenEnv ?? options.assignTokenEnv; // one token for every role (an account's variable is already in `options` through `secretEnv`): `codex` (dispatchTokenEnv), `github-copilot` (assignTokenEnv)
  if (typeof tokenEnv === 'string') return () => (String(env?.[tokenEnv] ?? '').trim() ? { ok: true } : { error: `missing environment variable: ${tokenEnv}` });
  return undefined;
}

/** Network self-test of the sessions adapter (`claude-routines`: 401 / 404 from the API = ok); another adapter = nothing to test. */
export async function sessionsSelftest(config, { fetchImpl } = {}) {
  if ((config.adapters?.sessions ?? 'none') !== 'claude-routines') return { ok: true, skipped: true };
  const { selftest } = await import('#adapters/sessions-claude-routines/lib/fire.mjs');
  return selftest(fetchImpl ? { fetchImpl } : {});
}
