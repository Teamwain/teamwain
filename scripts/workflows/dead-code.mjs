#!/usr/bin/env node
// scripts/workflows/dead-code.mjs - the task `dead-code` of `teamwain-lib-dead-code.yml` (T38, #493): the weekly scan for code nothing uses any more (knip). Logic and texts: core/checks/dead-code.mjs.
//   node scripts/workflows/run-task.mjs dead-code --check            writes `skip=true|false` (no package.json or the Python profile = true)
//   node scripts/workflows/run-task.mjs dead-code --scan [--out]     job `scan` (NO token, NO secret): runs knip, drops what the config explains, writes the JSON (default $RUNNER_TEMP/dead-code.json), `ok=true`
//   node scripts/workflows/run-task.mjs dead-code --report [--in]    job `report` (issues: write, NO project code): keeps ONE issue (label + marker): created / updated while something is found, closed when clean
// A warning only: findings never fail a run (exit 0); a knip crash or a refused write is a ::warning::. exit 2 = bad input. Nothing is deleted. The scan is cut at MAX_SECONDS (the price of the minutes, STOP of #493).
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { DEFAULT_LANGUAGE, isLanguage, t } from '#core/i18n/index.mjs';
import { loadProject } from '#core/init/project.mjs';
import { activeProfile } from '#core/profiles/gate.mjs';
import { readTracked } from '#core/checks/wiring-guard.mjs';
import { DEAD_CODE_LABEL, DEAD_CODE_LABEL_COLOR, DEAD_CODE_MARKER, ISSUE_LABELS, KNIP_INCLUDE, KNIP_VERSION, filterFindings, parseKnip, planDeadCode, skipReason } from '#core/checks/dead-code.mjs';
import { WAITING_LABEL } from '#core/human/constants.mjs';

/** The run of the scan is cut here (seconds); GitHub-hosted minutes cost money. */
export const MAX_SECONDS = 300;
const MAX_REPORT_ITEMS = 5000;
const fail = (out, msg) => { out(`::error::dead-code: ${msg}`); return 2; };
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
const setOutput = (env, name, value) => { if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`); };

/** Language of the project (config of the checkout), default `en`; a missing or unreadable config is not an error of this task. */
function languageOf(root) {
  try { const l = loadProject(root).config.project?.language; return isLanguage(l) ? l : DEFAULT_LANGUAGE; } catch { return DEFAULT_LANGUAGE; }
}

/** Why the project is not scanned (a catalog key) or null. */
export function whySkipped(root) {
  const cfg = readJson(join(root, 'teamwain.config.json'));
  return skipReason({ hasPackageJson: existsSync(join(root, 'package.json')), profile: cfg ? activeProfile(cfg) : null });
}

/** Runs knip in `root` (argv, no shell). @returns {{ ok: true, report: object, seconds: number } | { ok: false, reason: string }} */
export function runKnip(root, { spawn = spawnSync, now = () => Date.now() } = {}) {
  const started = now();
  const r = spawn('npx', ['--yes', `knip@${KNIP_VERSION}`, '--include', KNIP_INCLUDE.join(','), '--reporter', 'json', '--no-exit-code', '--no-progress'],
    { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: MAX_SECONDS * 1000 });
  const seconds = Math.round((now() - started) / 1000);
  if (r.error) return { ok: false, reason: `${r.error.code === 'ETIMEDOUT' ? `cut after ${MAX_SECONDS} s` : String(r.error.message).split('\n')[0]}` };
  if (r.status !== 0) return { ok: false, reason: `knip ended with ${r.status}: ${String(r.stderr ?? '').split('\n').find(Boolean)?.slice(0, 160) ?? ''}` };
  try { return { ok: true, report: JSON.parse(r.stdout), seconds }; } catch { return { ok: false, reason: 'the output of knip is not JSON' }; }
}

/** @param {{ env?: object, argv?: string[], out?: Function, summary?: Function, knip?: Function, client?: object }} o injected by the tests @returns {Promise<number>} the exit code */
export async function run({ env = process.env, argv = process.argv.slice(2), out = console.log, summary = () => {}, knip = runKnip, client } = {}) {
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  const mode = ['--check', '--scan', '--report'].find((m) => argv.includes(m));
  const fileOf = (flag, dflt) => argv.find((a) => a.startsWith(`${flag}=`))?.slice(flag.length + 1) || join(env.RUNNER_TEMP || root, dflt);
  const lang = languageOf(root);
  const done = (text) => { out(`dead-code: ${text}`); summary(`### teamwain dead-code\n\n${text}\n`); };

  if (mode === '--check') {
    const why = whySkipped(root);
    setOutput(env, 'skip', why ? 'true' : 'false');
    done(why ? t('deadcode.summary.skipped', { reason: t(`deadcode.${why}`, {}, lang) }, lang) : 'scan');
    return 0;
  }

  if (mode === '--scan') {
    const file = fileOf('--out', 'dead-code.json');
    const why = whySkipped(root);
    if (why) { done(t('deadcode.summary.skipped', { reason: t(`deadcode.${why}`, {}, lang) }, lang)); return 0; }
    const r = knip(root);
    if (!r.ok) { out(`::warning::dead-code: the scan did not finish (${r.reason}); nothing was changed`); summary(`### teamwain dead-code\n\nThe scan did not finish: ${r.reason}\n`); return 0; }
    let found;
    try { found = parseKnip(r.report); } catch (e) { out(`::warning::dead-code: ${e.message}`); return 0; }
    const wiring = readJson(join(root, 'teamwain.wiring.json')) ?? {};
    const kept = filterFindings(found, { read: (f) => readTracked(root, f), config: wiring });
    writeFileSync(file, JSON.stringify({ v: 1, version: KNIP_VERSION, seconds: r.seconds, files: kept.files, dependencies: kept.dependencies }));
    setOutput(env, 'ok', 'true');
    if (r.seconds > MAX_SECONDS) out(`::warning::dead-code: the scan took ${r.seconds} s (more than ${MAX_SECONDS} s): look at the price of the minutes`);
    const text = kept.files.length || kept.dependencies.length
      ? t('deadcode.summary.found', { files: kept.files.length, deps: kept.dependencies.length, version: KNIP_VERSION, seconds: r.seconds }, lang)
      : t('deadcode.summary.clean', { version: KNIP_VERSION, seconds: r.seconds }, lang);
    done(text + (kept.files.length ? `\n\n${kept.files.slice(0, 40).map((f) => `- \`${f}\``).join('\n')}` : ''));
    return 0;
  }

  if (mode === '--report') {
    const data = readJson(fileOf('--in', 'dead-code-in/dead-code.json'));
    const list = (a) => Array.isArray(a) && a.length <= MAX_REPORT_ITEMS && a.every((x) => typeof x === 'string' && x.length < 400);
    if (!data || data.v !== 1 || !list(data.files) || !list(data.dependencies)) return fail(out, 'the result of the scan is missing or has a wrong shape');
    let project;
    try { project = loadProject(root); } catch (e) { return fail(out, String(e.message).split('\n')[0]); }
    const repo = project.config.project.repo;
    if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY.toLowerCase() !== repo.toLowerCase()) return fail(out, `this run is in ${env.GITHUB_REPOSITORY}, the config is for ${repo}`);
    let gh = client;
    if (!gh) {
      if (!env.GITHUB_TOKEN) return fail(out, 'GITHUB_TOKEN is missing');
      gh = ghClient({ token: env.GITHUB_TOKEN, repo });
    }
    const runUrl = env.GITHUB_SERVER_URL && env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${repo}/actions/runs/${env.GITHUB_RUN_ID}` : undefined;
    const findings = { files: data.files, dependencies: data.dependencies };
    try {
      const all = await gh.paginate(`/repos/${repo}/issues?state=all&labels=${encodeURIComponent(DEAD_CODE_LABEL)}`);
      const ours = all.filter((i) => !i.pull_request && i.user?.type === 'Bot' && String(i.body ?? '').includes(DEAD_CODE_MARKER)).sort((a, b) => b.number - a.number)
        .map((i) => ({ number: i.number, state: i.state, title: i.title, body: i.body }));
      const plan = planDeadCode({ issues: ours, findings, lang, runUrl });
      if (plan.action === 'create') {
        for (const [name, color] of [[DEAD_CODE_LABEL, DEAD_CODE_LABEL_COLOR], [WAITING_LABEL, 'd93f0b']]) {
          try { await gh.call('GET', `/repos/${repo}/labels/${encodeURIComponent(name)}`); } catch (e) { if (e?.status === 404) await gh.call('POST', `/repos/${repo}/labels`, { name, color }); else throw e; }
        }
        const made = await gh.call('POST', `/repos/${repo}/issues`, { title: plan.title, body: plan.body, labels: ISSUE_LABELS });
        done(`${plan.title} - created the issue #${made?.number ?? '?'}`);
      } else if (plan.action === 'update') {
        await gh.call('PATCH', `/repos/${repo}/issues/${plan.number}`, { title: plan.title, body: plan.body });
        done(`${plan.title} - updated the issue #${plan.number}`);
      } else if (plan.action === 'close') {
        await gh.call('POST', `/repos/${repo}/issues/${plan.number}/comments`, { body: plan.comment });
        await gh.call('PATCH', `/repos/${repo}/issues/${plan.number}`, { state: 'closed', state_reason: 'completed' });
        done(`clean - closed the issue #${plan.number}`);
      } else done(findings.files.length || findings.dependencies.length ? 'the issue is up to date' : 'clean - nothing to do');
      return 0;
    } catch (e) {
      const why = String(e?.message ?? e).split('\n')[0].slice(0, 200);
      out(`::warning::dead-code: nothing was written (${why}). The report job needs \`issues: write\`.`);
      summary(`### teamwain dead-code\n\nNothing was written: ${why}\n`);
      return 0;
    }
  }
  return fail(out, 'use --check, --scan or --report');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  process.exitCode = await run({ summary: file ? (text) => appendFileSync(file, text) : undefined });
}
