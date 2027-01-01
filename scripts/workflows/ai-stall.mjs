#!/usr/bin/env node
// scripts/workflows/ai-stall.mjs - the task `ai-stall` of `teamwain-lib-ai-stall.yml` (T53, #548): when the hourly chat task did not start by the time the ack promised, ONE comment says so. No AI, no claude.ai call.
//   node scripts/workflows/run-task.mjs ai-stall      (schedule + workflow_dispatch; only `ai.mode: chat-task`, any other project gets nothing; `routines-api` = the Dispatcher watches, #1092)
// Reads `.teamwain/ai-schedule.json` + the queue (read-only), writes one comment under the oldest stalled item (hidden marker = never twice). A refused write is a ::warning:: and exit 0.
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { DEFAULT_LANGUAGE, isLanguage } from '#core/i18n/index.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { loadProject } from '#core/init/project.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { AI_SCHEDULE_FILE, isChatTaskMode, readScheduleText, windowOfConfig } from '#core/dispatch/ai-mode.mjs';
import { detectAiStall, stallBody, stallMarker } from '#core/dispatch/ai-stall.mjs';

const fail = (out, msg) => { out(`::error::ai-stall: ${msg}`); return 2; };

/** @param {{ env?: object, client?: object, out?: Function, summary?: Function, readFile?: Function, now?: Date }} o  injected by the tests */
export async function run({ env = process.env, client, out = console.log, summary, now = new Date(), readFile = (p) => readFileSync(p, 'utf8') } = {}) {
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  let project;
  try { project = loadProject(root); } catch (e) { return fail(out, String(e.message).split('\n')[0]); }
  const { project: p } = project.config;
  if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY.toLowerCase() !== p.repo.toLowerCase()) return fail(out, `this run is in ${env.GITHUB_REPOSITORY}, the config is for ${p.repo}`);
  if (!isChatTaskMode(project.config)) { out('ai-stall: ai.mode is not `chat-task`, nothing to do'); return 0; }
  let gh = client;
  if (!gh) {
    if (!env.GITHUB_TOKEN) return fail(out, 'GITHUB_TOKEN is missing');
    gh = ghClient({ token: env.GITHUB_TOKEN, repo: p.repo });
  }
  const lang = isLanguage(p.language) ? p.language : DEFAULT_LANGUAGE;
  let readyLabel = emit('label.pripraveno', lang);
  try { readyLabel = loadProjectFile('workQueue', root).labels?.state?.pripraveno ?? readyLabel; } catch { /* a project without the queue file: the label of the language */ }
  const scheduleText = await readScheduleText({ api: (m, path) => gh.call(m, path), repo: p.repo, readLocal: () => readFile(join(root, AI_SCHEDULE_FILE)) }); // none yet: "within an hour"
  try {
    const found = await detectAiStall({ api: (m, path) => gh.call(m, path), repo: p.repo, readyLabel, scheduleText, now, timeZone: p.timezone, window: windowOfConfig(project.config) });
    if (!found) { out('ai-stall: nothing is behind its promise'); return 0; }
    const { item, schedule } = found;
    const comments = await gh.paginate(`/repos/${p.repo}/issues/${item.number}/comments`);
    if (comments.some((c) => c.user?.type === 'Bot' && String(c.body ?? '').startsWith(stallMarker()))) { out(`ai-stall: #${item.number} already has the comment`); return 0; }
    await gh.call('POST', `/repos/${p.repo}/issues/${item.number}/comments`, { body: stallBody({ schedule, lang }) });
    out(`ai-stall: added the comment under #${item.number} (${item.kind})`);
    summary?.(`### teamwain ai-stall\n\n#${item.number}: the AI did not start (${item.kind})\n`);
    return 0;
  } catch (e) {
    const why = String(e?.message ?? e).split('\n')[0].slice(0, 200);
    out(`::warning::ai-stall: nothing was written (${why}). The workflow needs \`issues: write\` and \`pull-requests: read\`.`);
    return 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  process.exitCode = await run({ summary: file ? (text) => appendFileSync(file, text) : undefined });
}
