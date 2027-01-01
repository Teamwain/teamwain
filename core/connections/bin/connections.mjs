#!/usr/bin/env node
// core/connections/bin/connections.mjs — T100g (#1121): the commands of the role Zadavatel for an idea with more files. No write; the input are files with answers of the GitHub REST API, only `month` and `time` read GitHub itself.
//   node core/connections/bin/connections.mjs state  --issue <idea.json> --comments <comments.json>                       -> JSON { state, settled, files, links, questions, change, context, criteria }
//   node core/connections/bin/connections.mjs render --issue <idea.json> --comments <comments.json> --draft <draft.json>  -> the text of the comment
//   node core/connections/bin/connections.mjs closed --issue <idea.json>                                                -> the text for a task whose idea is closed or was moved to another repository (written once, see NOTE_MARKS)
//   node core/connections/bin/connections.mjs start  --issue <idea.json> --comments <comments.json> --task <task.json>     -> first line `start` (give it the ready label) or `ask`; behind `ask` the sentence for the person and, where there is one, the link where they answer (T152, #1338)
//   node core/connections/bin/connections.mjs time   --repo <owner/name> --issue <idea.json> --comments <comments.json>   -> T194 (#1400): "how long does it take you today?" for the end of the comment that the building has started; nothing when there is no confirmed plan or any idea of the project was asked already
//   node core/connections/bin/connections.mjs month  --repo <owner/name>                                                -> `none`, or `ask <N>` and below it the comment for the idea #N: the app has run for a month, how long does it take now. Looks once a day, inside `ai.window`.
//   node core/connections/bin/connections.mjs touches --repo <owner/name>                                              -> CH29: `none`, or JSON [{ number, touches, comment }]: steps nobody can start, because their header names whole folders, with the exact line and the comment for the person
// `start` may also print `fix` and below it why: `claim` would refuse such a step for ever (CH29).
// T102 (#1197): `planFirst` in the output = this project builds only from a confirmed plan, the draft then has "plan" (core/connections/plan.mjs).
// `draft` = { "links": [{ "from", "to", "why" }], "questions": [{ "text", "example" }] }. Exit 0 = the output holds, 1 = it does not (the reason on the output).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { approvalAppId } from '#core/approval/overview-app.mjs';
import { loadProjectConfig, loadProjectFile, projectRoot, protectedProjectPaths } from '#core/config/index.mjs';
import { pickLanguage, t } from '#core/i18n/index.mjs';
import { loadWorkQueue, parseMeta } from '#core/queue/prompt-issue.mjs';
import { loadRisk } from '#core/risk/risk.mjs';
import { anyIdea, loadLaunch } from '#core/story/load.mjs';
import { asksTime, isLookHour, isMonthOver, timeQuestion } from '#core/story/saved.mjs';
import { listTree } from '#core/queue/bin/repo-inputs.mjs';
import { queuedLabelOf } from '#core/dispatch/approve-reply.mjs';
import { ideaSourceOf } from '#core/dispatch/dispatch-zadavatel.mjs';
import { controlTouches } from '#core/queue/control-touches.mjs';
import { heldTouches } from '../touches.mjs';
import { renderQuestion } from '../format.mjs';
import { noteText } from '../closed.mjs';
import { planFirst } from '../hold.mjs';
import { startDecision, whyText } from '../start.mjs';
import { connectionState, taskText } from '../state.mjs';
import { answerLink, stepsPage } from '../wizard-app.mjs';
import { read } from './fetch-ideas.mjs';

const FLAGS = ['--issue', '--comments', '--draft', '--task'];

const speakers = (project) => ({ actors: project.trust?.actors ?? [], approvalAppId: approvalAppId(project.trust) });

/** A client for reading over the tools the session has (it has no token). */
const readerOf = (repo) => {
  const call = async (method, path) => { const { data, said } = read(`/repos/${repo}${path}`); if (data === null) throw Object.assign(new Error('GitHub did not answer'), { status: Object.values(said).find(Boolean) }); return data; };
  return { repo, call, raw: call };
};

const REPO = /^[\w.-]+\/[\w.-]+$/;

/** T194 (#1400): one question for the whole project, because the story reads one answer. Not known whether it was asked = it is not asked. */
async function time(repo, { idea, comments }, { write, project, lang, wq, client = readerOf(repo) }) {
  try {
    if (!REPO.test(repo ?? '')) throw new Error('use: time --repo <owner/name> --issue <file> --comments <file>');
    const ctx = speakers(project), now = connectionState(idea, comments, ctx.actors, { plan: planFirst(project) }), asked = (list) => list.some((c) => asksTime(c, ctx));
    if (planFirst(project) && now.state === 'confirmed' && now.plan && !asked(comments) && await anyIdea(client, { wq: wq ?? loadWorkQueue(), fits: asked }) === false) write(timeQuestion('before', lang));
    return 0;
  } catch (err) { write(`CHYBA: ${err.message}`); return 1; }
}

/** T194 (#1400): a project that builds without a plan was never asked the first time, so nothing is read there. */
async function month(repo, { write, config, train, wq, client = readerOf(repo), now = Date.now() }) {
  try {
    if (!REPO.test(repo ?? '')) throw new Error('use: month --repo <owner/name>');
    const project = config ?? loadProjectConfig(projectRoot()), ctx = speakers(project);
    if (!planFirst(project) || !isLookHour(project, now)) { write('none'); return 0; }
    const launch = await loadLaunch(client, { config: project, train: train ?? loadProjectFile('releaseTrain'), wq: wq ?? loadWorkQueue(), fits: (comments) => comments.some((c) => asksTime(c, ctx, 'before')), settled: (comments) => comments.some((c) => asksTime(c, ctx, 'after')) });
    write(isMonthOver(launch, ctx, now) ? `ask ${launch.idea}\n${timeQuestion('after', pickLanguage({ config: project }))}` : 'none');
    return 0;
  } catch (err) { write(`CHYBA: ${err.message}`); return 1; }
}

async function touches(repo, { write, config, wq = loadWorkQueue(), client = readerOf(repo), repoFiles, protectedPaths = protectedProjectPaths() }) {
  try {
    if (!REPO.test(repo ?? '')) throw new Error('use: touches --repo <owner/name>');
    const root = projectRoot(), project = config ?? loadProjectConfig(root), lang = pickLanguage({ config: project }), issues = [];
    for (let page = 1; page <= 10; page += 1) { const got = await client.call('GET', `/issues?state=open&labels=${encodeURIComponent(wq.labels.prompt)}&per_page=100&page=${page}`); issues.push(...got); if (got.length < 100) break; }
    const ideas = new Map(), wanted = new Set(issues.filter((i) => /office files\b/.test(i.body ?? '')).map((i) => ideaSourceOf(i.body)).filter((n) => n > 0));
    for (const n of wanted) try { ideas.set(n, await client.call('GET', `/issues/${n}`)); } catch (err) { if (![404, 410].includes(err?.status)) throw err; } // S3: only the mark of the idea says that the step is the conversion; a deleted idea says nothing
    const held = heldTouches(issues, { ideas, wq, project, protectedPaths, repoFiles: repoFiles ?? listTree(root, project.project.defaultBranch), queued: queuedLabelOf(wq, lang), lang });
    write(held.length ? JSON.stringify(held, null, 2) : 'none');
    return 0;
  } catch (err) { write(`CHYBA: ${err.message}`); return 1; }
}

export function main(argv, { write = (s) => console.log(s), config, ...reading } = {}) {
  if (argv[0] === 'month') return month(argv[1] === '--repo' && argv.length === 3 ? argv[2] : '', { write, config, ...reading });
  if (argv[0] === 'touches') return touches(argv[1] === '--repo' && argv.length === 3 ? argv[2] : '', { write, config, ...reading });
  try {
    const [command, ...rest] = argv, files = {}; let repo;
    for (let i = 0; i < rest.length; i += 2) {
      if (command === 'time' && rest[i] === '--repo') { repo = rest[i + 1]; continue; }
      if (!FLAGS.includes(rest[i]) || !rest[i + 1]) throw new Error(`unknown or empty: ${rest[i]}`);
      files[rest[i]] = JSON.parse(readFileSync(rest[i + 1], 'utf8'));
    }
    const idea = files['--issue'], comments = files['--comments'];
    if (!['state', 'render', 'closed', 'start', 'time'].includes(command) || !Number.isInteger(idea?.number) || (command !== 'closed' && !Array.isArray(comments))) throw new Error('use: state|render --issue <file> --comments <file> [--draft <file>], time --repo <owner/name> --issue <file> --comments <file>, month|touches --repo <owner/name>, start --issue <file> --comments <file> --task <file>, or closed --issue <file>');
    const project = config ?? loadProjectConfig(projectRoot()), lang = pickLanguage({ config: project });
    if (command === 'closed') { write(noteText(idea.moved === true ? 'moved' : 'closed', idea.number, { heading: loadWorkQueue().nightShift.noteHeading, lang, plan: planFirst(project) })); return 0; }
    if (command === 'start') {
      if (typeof files['--task']?.body !== 'string') throw new Error('start needs --task <file> with the title and the body of the task');
      const wq = loadWorkQueue(), protectedPaths = protectedProjectPaths(), never = controlTouches(parseMeta(files['--task'].body, wq).meta?.touches, protectedPaths), bad = ['wide', 'own'].filter((k) => never[k].length);
      if (bad.length) { write(['fix', ...bad.map((k) => t(`queue.cmd.never.${k}`, { list: never[k].join(', ') }, lang))].join('\n')); return 0; }
      const d = startDecision(files['--task'], { issue: idea, comments }, { first: planFirst(project), actors: project.trust?.actors ?? [], wq, riskCfg: loadRisk(), protectedPaths });
      write(d.start ? 'start' : ['ask', t('connections.start.ask', { why: whyText(d.why, lang) }, lang), stepsPage(idea, project)].filter(Boolean).join('\n'));
      return 0;
    }
    if (command === 'time') return time(repo, { idea, comments }, { write, project, lang, ...reading });
    const planned = planFirst(project), now = connectionState(idea, comments, project.trust?.actors ?? [], { plan: planned });
    if (command === 'state') { write(JSON.stringify({ planFirst: planned, ...now, ...taskText(now, lang, { profile: project.app?.profile }) }, null, 2)); return 0; }
    if (!['ask', 'changed'].includes(now.state)) throw new Error(`nothing to ask: the state is "${now.state}"`);
    if (planned && !files['--draft']?.plan) throw new Error('this project builds from a plan: the draft needs "plan"');
    write(renderQuestion(files['--draft'], { files: now.files, lang, link: answerLink(idea, project) }));
    return 0;
  } catch (err) { write(`CHYBA: ${err.message}`); return 1; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = await main(process.argv.slice(2));
