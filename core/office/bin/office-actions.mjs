#!/usr/bin/env node
// core/office/bin/office-actions.mjs - task `office` of `teamwain-lib-office.yml` (T132, #1288): the office of a company from the page of a project on GitHub, without a terminal.
//   --check   no key, reads only: is it a request, or a "yes" / "no" of a person who may approve? Anybody else ends here without a word
//   --gate    no key: is the project private? When it is not, or GitHub does not say, it explains why and the step with the key never starts
//   --run     the only one with the keys: writes the plan into the task, or (after a "yes" to exactly this plan) does it
//   --record  in another job, no key, the only one that may write into the project: writes the number of the new database down, or opens a change with it (../record.mjs)
// The settings come from the DEFAULT BRANCH. Everything of the event is data: it is read from the event file, never from a command line, and checked again by GitHub. The log carries words of the program, never a value of a person.
// Exit: 0 = done, asked, refused with a sentence, or nothing to do; 1 = it did not work; 2 = wrong wiring.
import { appendFileSync, readFileSync } from 'node:fs';
import { main as officeCommand } from '#bin/commands/office.mjs';
import { roleMembers } from '#core/approval/team.mjs';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { isDirectRun } from '#core/direct-run.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { INSTALL_BOT_LOGIN } from '#core/human/constants.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { answerMark, answerOf, fieldsOf, isSpent, NOTE_MARK, OFFICE_LABEL, planId, requestOf, runOffice, SETUP_KEY, stateLine, texts } from '../actions.mjs';
import { saysKind, stageOf } from '../convert.mjs';
import { DEPLOY_KEY } from '../deploy-key.mjs';
import { databaseBlock, handOver, recordDatabase, takeOver } from '../record.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version;
const isId = (n) => Number.isSafeInteger(n) && n > 0, hasLabel = (issue) => (issue?.labels ?? []).some((l) => (l?.name ?? l) === OFFICE_LABEL);

/** Which kind of run it is; `null` = none of ours. */
function kindOf(name, event) {
  if (name === 'workflow_dispatch') return 'hand';
  if (!isId(event.issue?.number) || event.issue.pull_request) return null;
  if (name === 'issues') return event.action === 'labeled' && event.label?.name === OFFICE_LABEL && event.issue.user?.login !== INSTALL_BOT_LOGIN ? 'task' : null;
  return name === 'issue_comment' && event.action === 'created' && isId(event.comment?.id) ? 'answer' : null;
}

/** Only a clear "private" counts: `internal` is seen by the whole enterprise. */
async function isPrivate(gh) { try { const r = await gh.call('GET', `/repos/${gh.repo}`); return r?.private === true && r.visibility === 'private'; } catch { return false; } }

/** The answer as GitHub has it now, under a task that is still open. `again` = the run was started again; then a "yes" that was used up already is `{ spent: true }`, so that somebody says so. */
async function readAnswer(gh, event, approvers, again) {
  const { number } = event.issue, issue = await gh.call('GET', `/issues/${number}`);
  if (issue.state !== 'open' || issue.pull_request || !hasLabel(issue)) return null;
  const comments = await gh.paginate(`/issues/${number}/comments`, { strict: true });
  return answerOf(comments, event.comment, approvers) ?? (again && isSpent(comments, event.comment, approvers) ? { spent: true } : null);
}

/** Everything behind the key. `post(text, state?)` writes into the task. */
async function work({ kind, event, gh, env, approvers, words, post, open, close, out, tools, runLink, again, made, config }) {
  const keys = [env[SETUP_KEY], env[DEPLOY_KEY]].filter(Boolean);
  const appFollows = (request) => request.what === 'setup' && fieldsOf(event.issue?.body).next === 'app';
  const run = async (request, yes, approved) => {
    const r = await runOffice(request, { ...tools, deps: { ...tools.deps, note: (line) => out(`office: the second key: ${line}`), appFollows: appFollows(request) }, yes, approved });
    for (const [word, values] of r.said) { out(`office: ${word}`); if (word === 'wrangler') for (const l of keys.reduce((s, k) => s.replaceAll(k, '…'), String(values.log ?? '')).split('\n')) out(`  | ${l}`); } // the record of the program belongs here, not into the task
    return r;
  };
  /** What stands in the way of the app: the database would be made and there would be nowhere to write its number. An app we cannot get ready is said before the desk, which was wanted for it. '' = nothing. */
  const heldBy = async (request) => {
    if (request.what !== 'app' && !appFollows(request)) return '';
    const stage = await stageOf(gh, { base: config.project.defaultBranch, config });
    return stage === 'cannot' || (request.what === 'app' && stage !== 'ready') ? stage : '';
  };
  /** Asks for a "yes" to what would happen now. Without a plan the same "yes" only makes a new one. */
  const ask = async (request, note = '') => {
    const held = await heldBy(request); if (held) { await post(words.held(held, saysKind(config)), { request, plan: null, [held]: true }); return 0; }
    if (!env[SETUP_KEY]) { await post(words.noKey(), { request, plan: null }); return 0; }
    const { ok, said } = await run(request, false);
    if (!ok) { await post(words.failed(said, runLink), { request, plan: null }); return 1; }
    await post(`${note ? `${note}\n\n` : ''}${words.plan(request, said)}`, { request, plan: planId(request, said, VERSION) });
    return 0;
  };
  if (kind !== 'answer') {
    const { request, problem } = requestOf(kind === 'hand' ? event.inputs : fieldsOf(event.issue.body), { trials: tools.deps.trials });
    if (problem || keys.some((k) => Object.values(request).some((v) => String(v).includes(k)))) { await post(words.problem(problem ?? 'badValue')); return kind === 'hand' ? 1 : 0; }
    if (kind === 'hand') await open(request);
    return ask(request);
  }
  const answer = await readAnswer(gh, event, approvers, again);
  if (!answer) { out('office: this answer does not count any more'); return 0; }
  if (answer.spent) { await post(words.spent()); return 1; }
  const { state: { request, plan }, word } = answer;
  if (word === 'no') { await post(words.stopped()); await close(); return 0; }
  if (!plan || !env[SETUP_KEY] || await heldBy(request)) return ask(request);
  const now = await run(request, false);
  if (!now.ok) { await post(words.failed(now.said, runLink), { request, plan: null }); return 1; }
  const id = planId(request, now.said, VERSION);
  if (id !== plan) { await post(`${words.changed()}\n\n${words.plan(request, now.said)}`, { request, plan: id }); return 0; }
  const { ok, said } = await run(request, true, now.said), database = said.find(([w]) => w === 'd1')?.[1];
  if (database) made({ ...database, running: ok && said.some(([w]) => ['deployed', 'deployRuns', 'deploySkipped'].includes(w)) }); // also when the rest did not work: the database is there
  if (!ok) { await post(words.failed(said, runLink), { request, plan: null }); return 1; }
  await post(words.done(said, appFollows(request)), { request, plan: null, done: true }); await close(); // the plan is used up: under a task opened again the same "yes" only makes a new one
  return 0;
}

/** T144: the job that may write into the project. It must never see a key, so with one it does not even start. */
async function record({ gh, env, words, runLink, server, wrong, out, base, keys, post }) {
  const found = takeOver(env.OFFICE_DATABASE); if (keys.length || !found) return wrong(keys.length ? 'this job may not have a key' : 'the database is not in the known shape');
  try { const done = await recordDatabase(gh, { ...found, base, server }, words.change(found)); const rest = found.running ? '' : `\n\n${words.restFailed()}`; /* the newest comment must not call a failure finished */ if (rest && ['written', 'there'].includes(done.word)) done.word = 'writtenOnly'; out(`office: record ${done.word}`); await post(found.issue, `${words.recorded(done, databaseBlock(found))}${rest}`); return 0; } catch (e) {
    out(`::error::office: the change was not opened (${Number.isInteger(e?.status) ? `HTTP ${e.status}` : 'no answer'})`); await post(found.issue, words.notRecorded(databaseBlock(found), runLink)).catch(() => {}); return 1;
  }
}

/** @param {{ env?: object, argv?: string[], fetchImpl?: typeof fetch, out?: (line: string) => void, office?: Function, deps?: object }} o the tests give the last ones */
export async function run({ env = process.env, argv = process.argv.slice(2), fetchImpl, out = console.log, office = officeCommand, deps = {} } = {}) {
  const wrong = (why) => { out(`::error::office: ${why}`); return 2; }, [mode] = argv;
  if (argv.length !== 1 || !['--check', '--gate', '--run', '--record'].includes(mode)) return wrong('exactly one of --check | --gate | --run | --record');
  let config, event;
  try { config = loadProjectConfig(projectRoot(env)); event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? '', 'utf8')); } catch { return wrong('the settings of the default branch or the event cannot be read'); }
  const { repo } = config.project, name = env.GITHUB_EVENT_NAME, lang = pickLanguage({ config }), approvers = roleMembers(config.trust, 'approvers');
  if (String(env.GITHUB_REPOSITORY ?? '').toLowerCase() !== repo.toLowerCase()) return wrong('this run is in another repository than the settings');
  if (!env.GH_TOKEN) return wrong('GH_TOKEN is missing');
  const proceed = (yes) => { if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `proceed=${yes}\n`); return 0; }, kind = config.office?.actions === false ? null : kindOf(name, event); // CH22: the file is there, so only a clear `false` switches it off
  if (!kind) { out('office: nothing to do (another event, or office.actions is off)'); return ['--run', '--record'].includes(mode) ? 0 : proceed(false); }

  const gh = ghClient({ token: env.GH_TOKEN, repo, ...(fetchImpl ? { fetchImpl, backoffMs: 1 } : {}) }), server = env.GITHUB_SERVER_URL || 'https://github.com', words = texts({ repo, lang, server });
  const runLink = `${server}/${repo}/actions/runs/${env.GITHUB_RUN_ID}`, keys = [env[SETUP_KEY], env[DEPLOY_KEY]].filter(Boolean);
  const again = Number(env.GITHUB_RUN_ATTEMPT) > 1;
  let number = kind === 'hand' ? null : event.issue.number;
  /** No key ever gets out of here, whatever anybody answered. Before a task exists (a run by hand) the summary of the run is the place. */
  const post = async (text, state) => {
    const body = keys.reduce((s, k) => s.replaceAll(k, '…'), text);
    if (number) await gh.call('POST', `/issues/${number}/comments`, { body: `${state ? stateLine(state) + answerMark(state) : ''}${body}` });
    else if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${body}\n`);
  };
  const open = async (request) => {
    ({ number } = await gh.call('POST', '/issues', { title: words.title(request), body: words.opened(request), labels: [OFFICE_LABEL] }));
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${server}/${repo}/issues/${number}\n`);
  };
  const close = () => gh.call('PATCH', `/issues/${number}`, { state: 'closed' });
  const made = ({ name, id, running }) => { if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `result=${handOver({ issue: number, name, id, running })}\n`); };
  if (mode === '--record') return record({ gh, env, words, runLink, server, wrong, out, base: config.project.defaultBranch, keys, post: (issue, text) => { number = issue; return post(`${NOTE_MARK}${text}`); } });
  try {
    if (mode === '--check') return proceed(kind !== 'answer' || await readAnswer(gh, event, approvers, again) !== null);
    const mine = await isPrivate(gh);
    if (!mine) { out('::warning::office: the project is not private, nothing was done'); if (mode === '--run') return 1; await post(words.notPrivate()); return proceed(false); }
    if (mode === '--gate') return proceed(true);
    return await work({ kind, event, gh, env, approvers, words, post, open, close, out, runLink, again, made, config, tools: { repo, lang, office, env, deps } });
  } catch (e) {
    out(`::error::office: stopped (${Number.isInteger(e?.status) ? `HTTP ${e.status}` : 'no answer'})`);
    if (mode === '--run') await post(words.broken(runLink)).catch(() => {});
    return 1;
  }
}

if (isDirectRun(import.meta.url)) process.exitCode = await run();
