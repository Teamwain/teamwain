// Ported from <upstream> scripts/release/flake-hunt.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — DLUH-125 (#1183), AUDIT-FLAKE-1 (#2020) CLI: the night hunt for flaky checks, the hunt without secrets, the report apart.
//   node core/train/bin/flake-hunt.mjs --check-skip        # reads only the API; writes skip=true|false to $GITHUB_OUTPUT
//   node core/train/bin/flake-hunt.mjs --out [<file>]      # job hunt: 3× `local-checks --full --retry-failed`, the result as JSON (check names and counts only); hunted=true after the file is written
//   node core/train/bin/flake-hunt.mjs --report [<file>]   # job report: the JSON of the hunt → run summary, the notification channel only on a finding; no JSON = "the hunt did not finish"
// Port: `npm run check:full` = the teamwain `local-checks` CLI (the same checks list), the captain / window workflow names and the ready label come from the release-train data of the DEFAULT branch, the channel is the
// notify adapter named in the project config. A bare `--out` / `--report` (no file) uses `$RUNNER_TEMP/flake-hunt.json` / `$RUNNER_TEMP/flake-hunt-in/flake-hunt.json`: run-task args cannot carry `$RUNNER_TEMP` (ARG_RE).
// Fail closed: an unreadable context or state = the run is skipped (the hunt is not more important than the train). The child process gets an ALLOW-LIST environment (no token, no secret, no runner files).
// The notification secrets and the event HMAC are read only by `--report` (the job report, a GitHub-hosted runner); the hunt with the code and the tests never sees them.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { clip } from '#core/messages/pr-ref.mjs';
import { parseRunOutput, classifyRuns, huntMessage, huntSummary, skipReason } from '#core/train/flake-hunt.mjs';
import { parseArgs, clientOf, loadNotify, makeNotify, outputsTo, summaryTo, runUrlOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';

export const RUNS = 3;
const MAX_NAMES = 50;
const LOCAL_CHECKS = resolve(import.meta.dirname, '..', '..', 'checks', 'bin', 'local-checks.mjs');

// POUCENI(#2020, upstream): the child (check:full = the tests and their dependencies) gets an ALLOW-LIST environment, never a deny-list — a deny-list of the notification variables let FACTORY_EVENT_HMAC into every test.
// A new variable for the checks goes here only with a reason; GITHUB_* without tokens and without the runner files (GITHUB_ENV / GITHUB_PATH / GITHUB_OUTPUT would let a test change the next steps of the job).
const CHILD_ENV_ALLOW = /^(PATH|HOME|LANG|LC_[A-Z_]+|TZ|CI|FORCE_FULL|SEMGREP_STRICT|NODE_ENV|JAVA_HOME|TMPDIR|RUNNER_TEMP|GITHUB_[A-Z0-9_]+)$/;
const CHILD_ENV_DENY = /_(TOKEN|SECRET|KEY|PASSWORD|HMAC)$|^GITHUB_(ENV|PATH|OUTPUT|STATE|STEP_SUMMARY)$/;

/** The environment of the child `check:full`: only the allow-list from `env` + FORCE_FULL=1. The input is not changed. */
export function childEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && CHILD_ENV_ALLOW.test(k) && !CHILD_ENV_DENY.test(k)) out[k] = v;
  return { ...out, FORCE_FULL: '1' };
}

async function checkSkip({ env, deps, log }) {
  const gh = clientOf(deps, env);
  let reason;
  try {
    const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
    const workflows = [ctx.names.captainWorkflow, ctx.names.windowWorkflow];
    const prs = await gh.call('GET', '/pulls?state=open&per_page=100');
    const runs = [];
    for (const wf of workflows) {
      for (const status of ['in_progress', 'queued']) runs.push(...(await gh.call('GET', `/actions/workflows/${encodeURIComponent(wf)}/runs?status=${status}&per_page=5`)).workflow_runs);
    }
    reason = skipReason({ prs, runs, readyLabel: ctx.cfg.labels?.ready, workflows });
  } catch (err) {
    reason = `stav GitHubu nečitelný (${String(err?.message ?? err).slice(0, 120)})`;
  }
  log(reason ? `🎯 běh se přeskakuje: ${reason}` : '🎯 nic nebrání lovu');
  if (reason) summaryTo(env)(`### Noční lov nestabilit — přeskočeno\n\n${reason}`);
  outputsTo(env)({ skip: reason ? 'true' : 'false' });
  return 0;
}

/** The record for the job report: names of the checks and counts only, nothing from the output of the tests. */
export const huntRecord = ({ flaky, red }, runs = RUNS) => ({ v: 1, runs, flaky, red });

/** The hunt: RUNS× check:full with the allow-list environment; the result to `out` (JSON) and `hunted=true` to $GITHUB_OUTPUT only after the file is written. */
export function hunt({ env = process.env, out = null, spawn = (cmd, args, opts) => spawnSync(cmd, args, opts), log = console.log } = {}) {
  const runs = [];
  const cEnv = childEnv(env);
  for (let i = 1; i <= RUNS; i += 1) {
    log(`🎯 běh ${i}/${RUNS}: local-checks --full --retry-failed`);
    const r = spawn(process.execPath, [LOCAL_CHECKS, '--full', '--retry-failed'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: cEnv });
    runs.push(parseRunOutput(`${r?.stdout ?? ''}\n${r?.stderr ?? ''}`, r?.status ?? 1));
  }
  const result = classifyRuns(runs);
  log(JSON.stringify(result));
  if (out) {
    writeFileSync(out, `${JSON.stringify(huntRecord(result))}\n`);
    outputsTo(env)({ hunted: 'true' });
  }
  return result;
}

const names = (a) => (Array.isArray(a) && a.length <= MAX_NAMES && a.every((n) => typeof n === 'string') ? a.map((n) => clip(n, 80)) : null);

/** The JSON of the hunt → { runs, flaky, red, green }; missing, unreadable or another shape = null (reported as "the hunt did not finish"). */
export function readHuntRecord(file) {
  let data;
  try { data = JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
  const flaky = names(data?.flaky), red = names(data?.red);
  if (data?.v !== 1 || !Number.isInteger(data.runs) || data.runs < 1 || data.runs > 10 || !flaky || !red) return null;
  return { runs: data.runs, flaky, red, green: !flaky.length && !red.length };
}

/** The message when the result of the hunt is missing (the job hunt failed, timed out or did not upload the artifact). */
export const notFinishedMessage = (runUrl = '') => ['🟡 Noční lov nedoběhl: výsledek lovu chybí', '→ podívejte se do běhu, co spadlo, a nechte to opravit', ...(runUrl ? [runUrl] : [])].join('\n');

/** The report: the run summary and a message (only on a finding or when the hunt did not finish). `notifyFn` can be replaced in a test. */
export async function report(file, { env = process.env, notifyFn } = {}) {
  const runUrl = runUrlOf(env);
  const rec = readHuntRecord(file);
  if (!rec) {
    summaryTo(env)('### Noční lov nestabilit — nedoběhl\n\nVýsledek lovu chybí nebo je nečitelný (job hunt).');
    await notifyFn(notFinishedMessage(runUrl));
    return null;
  }
  summaryTo(env)(huntSummary(rec, rec.runs));
  const text = huntMessage(rec, runUrl);
  if (text) await notifyFn(text);
  return rec;
}

/** `--out` / `--report`: the value, or the default file under $RUNNER_TEMP for a bare flag; no file at all = null. */
function fileOf(args, name, env, dflt) {
  const v = args.opt(name);
  if (v) return v;
  return args.flag(name) && env.RUNNER_TEMP ? join(env.RUNNER_TEMP, dflt) : null;
}

/** The notify adapter comes from the project config of the checkout (this job runs ON the default branch, no PR code); an unreadable config = the console adapter, the finding is not lost. */
async function notifyOf(env, deps) {
  let project;
  try { project = loadProjectConfig(deps.root ?? projectRoot(env)); } catch { project = undefined; }
  return makeNotify(await loadNotify(project, deps));
}

export async function main({ argv, env, deps = {} }) {
  const log = deps.log ?? console.log;
  const args = parseArgs(argv);
  if (args.flag('--check-skip')) return checkSkip({ env, deps, log });
  if (args.flag('--report')) {
    const file = fileOf(args, '--report', env, join('flake-hunt-in', 'flake-hunt.json'));
    if (!file) { console.error('❌ --report vyžaduje cestu k JSON z lovu (nebo RUNNER_TEMP)'); return 2; }
    await report(file, { env, notifyFn: await notifyOf(env, deps) });
    return 0;
  }
  const out = fileOf(args, '--out', env, 'flake-hunt.json');
  if (args.flag('--out') && !out) { console.error('❌ --out vyžaduje cestu k souboru (nebo RUNNER_TEMP)'); return 2; }
  return hunt({ env, out, spawn: deps.spawn, log }).red.length ? 1 : 0;
}
