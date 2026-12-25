#!/usr/bin/env node
// scripts/workflows/model-eol.mjs - the task `model-eol` of `teamwain-lib-update.yml` (T40, #495): the weekly "does a model of the config end?" watch.
//   node scripts/workflows/run-task.mjs model-eol
// Reads the models of the project config (core/models/eol.mjs) against the data file of the package (NO network call, NO paid model call) and keeps ONE issue (label `teamwain:model-eol` +
// `teamwain:ceka-na-info`, so the dashboard card "Waiting for you" lists it): created / updated while a model ends within 30 days or has ended, closed when none does.
// A write refused by GitHub is a ::warning:: and exit 0 (a weekly red run would only train people to ignore it). exit 2 = bad input (no token, wrong repo, no config).
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadProjectFile } from '#core/config/index.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { DEFAULT_LANGUAGE, isLanguage } from '#core/i18n/index.mjs';
import { loadProject } from '#core/init/project.mjs';
import { evaluateModelEol, loadModelEol, modelsInUse } from '#core/models/eol.mjs';
import { ISSUE_LABELS, MODEL_EOL_LABEL, MODEL_EOL_LABEL_COLOR, MODEL_EOL_MARKER, planModelEol } from '#core/models/eol-text.mjs';

const fail = (out, msg) => { out(`::error::model-eol: ${msg}`); return 2; };

async function ensureLabel(gh, repo, name, color) {
  try { await gh.call('GET', `/repos/${repo}/labels/${encodeURIComponent(name)}`); } catch (e) { if (e?.status === 404) await gh.call('POST', `/repos/${repo}/labels`, { name, color }); else throw e; }
}

/** Our issues (label + marker + written by a bot), newest first, open and closed. */
async function findIssues(gh, repo) {
  const list = await gh.paginate(`/repos/${repo}/issues?state=all&labels=${encodeURIComponent(MODEL_EOL_LABEL)}`);
  return list.filter((i) => !i.pull_request && i.user?.type === 'Bot' && String(i.body ?? '').includes(MODEL_EOL_MARKER)).sort((a, b) => b.number - a.number).map((i) => ({ number: i.number, state: i.state, title: i.title, body: i.body }));
}

/** @param {{ env?: object, client?: object, now?: Date, table?: object, out?: Function, summary?: Function }} o injected by the tests @returns {Promise<number>} the exit code */
export async function run({ env = process.env, client, now = new Date(), table, out = console.log, summary } = {}) {
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  let project;
  try { project = loadProject(root); } catch (e) { return fail(out, String(e.message).split('\n')[0]); }
  const { config } = project;
  const repo = config.project.repo;
  if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY.toLowerCase() !== repo.toLowerCase()) return fail(out, `this run is in ${env.GITHUB_REPOSITORY}, the config is for ${repo}`);
  let gh = client;
  if (!gh) {
    if (!env.GITHUB_TOKEN) return fail(out, 'GITHUB_TOKEN is missing');
    gh = ghClient({ token: env.GITHUB_TOKEN, repo });
  }
  const lang = isLanguage(config.project?.language) ? config.project.language : DEFAULT_LANGUAGE;
  const done = (text) => { out(`model-eol: ${text}`); summary?.(`### teamwain model-eol\n\n${text}\n`); };
  let items;
  try {
    let dispatch = null;
    if (config.files?.dispatch) { try { dispatch = loadProjectFile('dispatch', root); } catch { /* unreadable dispatch data: its tiers are not watched, the adapter models still are */ } }
    items = evaluateModelEol(modelsInUse(config, dispatch), table ?? loadModelEol(), { now });
  } catch (e) { out(`::warning::model-eol: the list of ending models cannot be read (${String(e?.message ?? e).split('\n')[0].slice(0, 160)}); nothing was changed`); return 0; }
  try {
    const plan = planModelEol({ issues: await findIssues(gh, repo), items, lang });
    if (plan.action === 'create') {
      for (const [name, color] of [[MODEL_EOL_LABEL, MODEL_EOL_LABEL_COLOR], [ISSUE_LABELS[1], 'd93f0b']]) await ensureLabel(gh, repo, name, color);
      const made = await gh.call('POST', `/repos/${repo}/issues`, { title: plan.title, body: plan.body, labels: ISSUE_LABELS });
      done(`${items.length} model(s) end - created the issue #${made?.number ?? '?'}`);
    } else if (plan.action === 'update') {
      await gh.call('PATCH', `/repos/${repo}/issues/${plan.number}`, { title: plan.title, body: plan.body });
      done(`${items.length} model(s) end - updated the issue #${plan.number}`);
    } else if (plan.action === 'close') {
      await gh.call('POST', `/repos/${repo}/issues/${plan.number}/comments`, { body: plan.comment });
      await gh.call('PATCH', `/repos/${repo}/issues/${plan.number}`, { state: 'closed', state_reason: 'completed' });
      done(`no model ends - closed the issue #${plan.number}`);
    } else done(items.length ? `${items.length} model(s) end - the issue is up to date` : 'no configured model ends - nothing to do');
    return 0;
  } catch (e) {
    const why = String(e?.message ?? e).split('\n')[0].slice(0, 200);
    out(`::warning::model-eol: nothing was written (${why}). The workflow needs \`issues: write\` and \`contents: read\`.`);
    summary?.(`### teamwain model-eol\n\nNothing was written: ${why}\n`);
    return 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  process.exitCode = await run({ summary: file ? (text) => appendFileSync(file, text) : undefined });
}
