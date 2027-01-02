#!/usr/bin/env node
// scripts/workflows/ack.mjs - the task `ack` of `teamwain-lib-ack.yml` (T50d, #529): the instant "received" comment of the hourly chat task (`ai.mode: chat-task`), no AI.
//   node scripts/workflows/run-task.mjs ack      reads the event of the run (issues opened / labeled, issue_comment created) and writes ONE comment per event.
// Everything from the event is DATA (nothing is run or interpolated). Only for `ai.mode: chat-task` and (T83b, #1147) `person-start`, where the comment holds the message for ChatGPT; any other project gets nothing. The time comes from `.teamwain/ai-schedule.json` (`minute`, written
// by the hourly task) in the time zone of the project and inside `ai.window` (T50f: outside it the comment names the first run of the morning); no file = "within an hour". A comment of the same key (the marker of a bot or of somebody from `trust.actors`) is never written twice. A refused write is a ::warning:: and exit 0.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { belongs } from '#core/github/may-write.mjs';
import { DEFAULT_LANGUAGE, isLanguage } from '#core/i18n/index.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { loadProject } from '#core/init/project.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { AI_SCHEDULE_FILE, isChatTaskMode, isPersonMode, readScheduleText, windowOfConfig } from '#core/dispatch/ai-mode.mjs';
import { isBuilding, isListening } from '#core/connections/wait.mjs';
import { ideaSourceOf } from '#core/dispatch/dispatch-zadavatel.mjs';
import { startComment } from '#core/setup/start-mode.mjs';
import { isWish } from '#core/approval/change-next.mjs';
import { ackBody, ackDecision, hasAck, isCalled, notStartedBody, scheduleMinute, waitsBody } from '#core/dispatch/ack.mjs';

const fail = (out, msg) => { out(`::error::ack: ${msg}`); return 2; };

/** @param {{ argv?: string[], env?: object, client?: object, out?: Function, summary?: Function, readEvent?: Function, readFile?: Function, now?: Date }} o  injected by the tests */
export async function run({ env = process.env, client, out = console.log, summary, now = new Date(), readEvent = (p) => JSON.parse(readFileSync(p, 'utf8')), readFile = (p) => readFileSync(p, 'utf8') } = {}) {
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  if (!existsSync(join(root, 'teamwain.config.json'))) { out('ack: teamwain is not installed here yet, nothing to do'); return 0; } // T281 (#1642): the caller has no gate job that would say so
  let project;
  try { project = loadProject(root); } catch (e) { return fail(out, String(e.message).split('\n')[0]); }
  const { project: p } = project.config;
  if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY.toLowerCase() !== p.repo.toLowerCase()) return fail(out, `this run is in ${env.GITHUB_REPOSITORY}, the config is for ${p.repo}`);
  const person = isPersonMode(project.config); // T83b: the comment then says what the person does; it promises no start
  if (!isChatTaskMode(project.config) && !person) { out('ack: ai.mode is not `chat-task`, nothing to do'); return 0; }
  let event;
  try { event = readEvent(env.GITHUB_EVENT_PATH ?? ''); } catch { return fail(out, 'the event payload (GITHUB_EVENT_PATH) cannot be read'); }
  const lang = isLanguage(p.language) ? p.language : DEFAULT_LANGUAGE;
  let readyLabel = emit('label.pripraveno', lang);
  try { readyLabel = loadProjectFile('workQueue', root).labels?.state?.pripraveno ?? readyLabel; } catch { /* a project without the queue file: the label of the language */ }
  let closed = [];
  try { const l = loadProjectFile('prRepair', root).labels; closed = [l.needsHuman, l.needsChat, l.opravarAttempts.at(-1), loadProjectFile('releaseTrain', root).labels.ready]; } catch { /* the hourly task says what it does with it */ }
  const wish = { closed, is: (c) => isWish(c, project.config.trust?.actors ?? []) };
  const decide = (proven) => ackDecision({ eventName: env.GITHUB_EVENT_NAME, event, readyLabel, proven, person, wish });
  let decision = decide(false), gh = client;
  const asked = !decision && event?.repository?.owner?.type === 'Organization' && decide(true); // T109: in a company a colleague may hide the membership, then GitHub is asked for the right itself
  if (!decision && !asked) { out('ack: this event needs no comment'); return 0; }
  if (!gh) {
    if (!env.GITHUB_TOKEN) return fail(out, 'GITHUB_TOKEN is missing');
    gh = ghClient({ token: env.GITHUB_TOKEN, repo: p.repo });
  }
  if (asked && await belongs((path) => gh.call('GET', path), p.repo, event.comment ?? event.issue, { company: true })) decision = asked;
  if (!decision) { out('ack: the author may not write into this project, no comment'); return 0; }
  const minute = person ? null : scheduleMinute(await readScheduleText({ api: (m, path) => gh.call(m, path), repo: p.repo, readLocal: () => readFile(join(root, AI_SCHEDULE_FILE)) })); // none yet: "within an hour"
  /** CH12: a step of an idea whose run is still at work. Not known = the usual sentence. */
  const building = async () => {
    const source = person || decision.key !== 'intake' ? 0 : ideaSourceOf(event.issue.body); if (!source) return false;
    try { const path = `/repos/${p.repo}/issues/${source}`; return isBuilding({ idea: await gh.call('GET', path), comments: await gh.paginate(`${path}/comments`), actors: project.config.trust?.actors ?? [], minute, now }); } catch { return false; }
  };
  try {
    const comments = await gh.paginate(`/repos/${p.repo}/issues/${decision.number}/comments`);
    if (hasAck(comments, decision.key, project.config.trust?.actors)) { out(`ack: #${decision.number} already has the comment ${decision.key}`); return 0; }
    if (decision.waits && isCalled(comments, project.config.trust?.actors)) { out(`ack: #${decision.number}: the person knows about the newest question already`); return 0; }
    await gh.call('POST', `/repos/${p.repo}/issues/${decision.number}/comments`, { body: decision.waits ? waitsBody({ key: decision.key, author: event.issue.user?.login, actors: project.config.trust?.actors, lang }) : notStartedBody({ key: decision.key, event, actors: project.config.trust?.actors, lang }) ?? (person ? startComment({ ...decision, repo: p.repo, branch: p.defaultBranch, lang }) : ackBody({ key: decision.key, now, minute, timeZone: p.timezone, lang, window: windowOfConfig(project.config), listening: decision.key.startsWith('comment:') && isListening({ issue: event.issue, comments, actors: project.config.trust?.actors ?? [], minute, now }), building: await building() })) });
    out(`ack: added the comment ${decision.key} under #${decision.number}`);
    summary?.(`### teamwain ack\n\n#${decision.number}: ${decision.key}\n`);
    return 0;
  } catch (e) {
    const why = String(e?.message ?? e).split('\n')[0].slice(0, 200);
    out(`::warning::ack: nothing was written (${why}). The workflow needs \`issues: write\`.`);
    return 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  process.exitCode = await run({ summary: file ? (text) => appendFileSync(file, text) : undefined });
}
