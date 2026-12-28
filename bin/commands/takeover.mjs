// bin/commands/takeover.mjs — `teamwain takeover plan [--dir P] [--answers file.json] [--json] [--language en|cs|de]` (T94f1, #920): what the takeover of an existing app would add, with a mobile app also the proposed `mobile.release`, switched off (T95f2, #955). Writes nothing.
// `teamwain takeover apply [--answers file.json] [--ref vX.Y.Z|SHA] [--checked-secrets] [--yes]` (T94k, #966): writes exactly the files of the plan. Without `--yes` it only shows them; with it, it adds files in the working folder and nothing else (no git, no GitHub).
// `teamwain takeover remove [--apply]` (T94h1, #921): the way back. Without `--apply` it only shows what would go; with it, it deletes files in the working folder and nothing else (no git, no GitHub).
// `teamwain takeover compare [--limit N | --pull N]` (T94g2, #922): would Teamwain have decided about the closed PRs the same way, part by part. Reads GitHub only (token in GH_TOKEN), switches nothing.
// `teamwain takeover switch <part> [--old a.yml] [--keep b.yml] [--not-compared] [--yes]` and `teamwain takeover back <part> [--old a.yml] [--yes]` (T94l, #967): hand one part over to Teamwain, or back. Without `--yes` they only show; with it, they change the states of workflows and variables on GitHub, never a file.
// `plan --approvals file.json` (T94q, #1008): the steps of the project and who approves them today, compared with Teamwain; the shape is in docs/workflows.md.
// Exit: 0 the plan is made or the files are removed / the PRs are compared (also with conflicts, questions, blockers and files that stay: they are the result), 1 a file could not be deleted / the comparison failed or is not complete, 2 bad usage / answers / not a folder / a damaged manifest. The logic lives in core/takeover/.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CONFIG_FILE, loadProjectConfig } from '#core/config/index.mjs';
import { TAKEOVER_PARTS } from '#core/config/takeover.mjs';
import { isLanguage, pickLanguage, t } from '#core/i18n/index.mjs';
import { readInside } from '#core/takeover/disk.mjs';
import { CompareError, compareProject, MAX_LIMIT } from '#core/takeover/replay/replay.mjs';
import { compareLines } from '#core/takeover/replay/texts.mjs';
import { parseObject } from '#core/takeover/parts.mjs';
import { applyPlan, isExactRef, writeTakeover } from '#core/takeover/apply.mjs';
import { applyLines, failureLine } from '#core/takeover/apply-report.mjs';
import { plannedApprovals } from '#core/takeover/approvals-disk.mjs';
import { answersProblems, planFolder } from '#core/takeover/plan-disk.mjs';
import { planLines } from '#core/takeover/plan-report.mjs';
import { applyRemoval, removalPlan } from '#core/takeover/remove.mjs';
import { removeLines } from '#core/takeover/remove-report.mjs';
import { realRoot } from '#core/init/fs-safe.mjs';
import { switchBack, switchOver } from '#core/takeover/switch-run.mjs';
import { switchErrorLines, switchLines } from '#core/takeover/switch-report.mjs';
import { isPart } from '#core/takeover/switch.mjs';
import { clientOf, parse, prNumber, redact, rootOf } from './common.mjs';

export const USAGE = 'teamwain takeover plan [--dir P] [--answers file.json] [--approvals file.json] [--json] [--language en|cs|de]\n  teamwain takeover apply [--dir P] [--answers file.json] [--ref vX.Y.Z|SHA] [--checked-secrets] [--yes] [--json] [--language en|cs|de]\n  teamwain takeover remove [--dir P] [--apply] [--json] [--language en|cs|de]\n  teamwain takeover compare [--dir P] [--limit N | --pull N] [--json] [--language en|cs|de]\n  teamwain takeover switch <part> [--dir P] [--old file.yml] [--keep file] [--not-compared] [--yes] [--json] [--language en|cs|de]\n  teamwain takeover back <part> [--dir P] [--old file.yml] [--yes] [--json] [--language en|cs|de]';
const OPTIONS = { answers: { type: 'string' }, approvals: { type: 'string' }, json: { type: 'boolean', default: false }, apply: { type: 'boolean', default: false }, language: { type: 'string' }, ref: { type: 'string' }, yes: { type: 'boolean', default: false }, 'checked-secrets': { type: 'boolean', default: false }, limit: { type: 'string' }, pull: { type: 'string' }, old: { type: 'string', multiple: true }, keep: { type: 'string', multiple: true }, 'not-compared': { type: 'boolean', default: false } };
const SWITCHES = Object.freeze(['switch', 'back']);

/** Answers of the person from a JSON file; without one there are none. */
function readAnswers(file) {
  if (file === undefined) return { answers: {} };
  let answers;
  try { answers = JSON.parse(readFileSync(resolve(file), 'utf8')); } catch { return { error: 'the file of --answers cannot be read as JSON' }; }
  const problems = answersProblems(answers);
  return problems.length ? { error: problems.join('\n') } : { answers };
}

/** Text of the list of approvals; a file that cannot be read is a damaged list, never "no list". */
const readList = (file) => { if (file === undefined) return undefined; try { return readFileSync(resolve(file), 'utf8'); } catch { return ''; } };

/** The language of the settings, read before a removal deletes them. */
const languageOf = (root) => pickLanguage({ config: parseObject(readInside(root, CONFIG_FILE) ?? '') ?? undefined });

function remove(root, { apply, json, language }, write) {
  const lang = language ?? languageOf(root);
  let result;
  try { result = apply ? applyRemoval(root) : removalPlan(root); } catch (e) { write(e.message); return 2; }
  if (json) write(JSON.stringify(result, null, 2)); else for (const line of removeLines(result, lang, { applied: apply })) write(line);
  return result.failed?.length ? 1 : 0;
}

/** Exit 0 also when it only shows; 1 = a file could not be written (then none was), 2 = something has to be solved or answered first. */
function apply(root, answers, values, write) {
  const lang = answers.language ?? languageOf(root);
  let result;
  try {
    result = applyPlan(root, { answers, ref: values.ref, checkedSecrets: values['checked-secrets'] });
    if (values.yes && !result.refusal) writeTakeover(root, result.files);
  } catch (e) { write(`takeover apply: ${redact(e)}`); write(failureLine(e, lang)); return 1; }
  const written = values.yes && !result.refusal;
  if (values.json) write(JSON.stringify({ written, ...result, ...(result.files ? { files: result.files.map(({ path, why }) => ({ path, why })) } : {}) }, null, 2)); else for (const line of applyLines(result, lang, { written })) write(line);
  return result.refusal ? 2 : 0;
}

async function compare(root, { json, language, limit, pull }, { env, fetchImpl, write }) {
  const T = (key, vars) => t(`takeover.compare.error.${key}`, vars, language ?? languageOf(root));
  const token = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (!token) { write(T('noToken')); return 2; }
  let report;
  try {
    report = await compareProject({ root, token, fetchImpl, ...(limit ? { limit: Number(limit) } : {}), ...(pull ? { pull: Number(pull) } : {}) });
  } catch (e) { write(e instanceof CompareError ? T(e.code, e.vars) : T('failed', { why: redact(e) })); return 1; }
  if (json) write(JSON.stringify(report, null, 2)); else for (const line of compareLines(report, language ?? languageOf(root))) write(line);
  return report.complete ? 0 : 1;
}

/** T94l: exit 0 = it is done, or it only showed what would happen; 1 = GitHub failed or it is not finished; 2 = something has to be solved first. */
async function hand(root, [direction, part], values, { env, fetchImpl, write, gh: given, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), wait }) {
  const lang = values.language ?? languageOf(root);
  const say = (lines) => { for (const line of lines) write(line); };
  let result; let repo;
  try {
    ({ project: { repo } } = loadProjectConfig(root));
    const token = env.GH_TOKEN || env.GITHUB_TOKEN;
    if (!token && !given) { say(switchErrorLines({ code: 'noToken', part, repo }, lang)); return 2; }
    const gh = given ?? clientOf({}, { GH_TOKEN: token }, repo);
    const tools = { sleep, redact, wait };
    result = direction === 'switch'
      ? await switchOver({ root, part, old: values.old, keep: values.keep, notCompared: values['not-compared'], yes: values.yes, gh, tools, compare: () => compareProject({ root, token, fetchImpl }) })
      : await switchBack({ root, part, old: values.old, yes: values.yes, gh, tools });
  } catch (e) { say(switchErrorLines({ code: direction === 'back' ? 'backByHand' : 'failed', part, repo, why: redact(e) }, lang)); return 1; }
  if (values.json) write(JSON.stringify(result, null, 2)); else say(switchLines(result, repo, lang));
  return { refused: 2, failed: 1 }[result.state] ?? 0;
}

/** Usage problem of the arguments, or null. */
function problemOf([command, part, ...more], values) {
  if (!['plan', 'apply', 'remove', 'compare', ...SWITCHES].includes(command) || more.length) return 'expected: takeover plan | takeover apply | takeover remove | takeover compare | takeover switch <part> | takeover back <part>';
  if (SWITCHES.includes(command) ? !isPart(part) : part !== undefined) return SWITCHES.includes(command) ? `takeover ${command}: which part? one of ${TAKEOVER_PARTS.join(', ')}` : `unexpected: ${part}`;
  if (!SWITCHES.includes(command) && values.old) return '--old is only valid with takeover switch and takeover back';
  if (command !== 'switch' && (values.keep || values['not-compared'])) return '--keep and --not-compared are only valid with takeover switch';
  if (command !== 'remove' && values.apply) return '--apply is only valid with takeover remove';
  if (!['plan', 'apply'].includes(command) && values.answers !== undefined) return '--answers is only valid with takeover plan and takeover apply';
  if (command !== 'apply' && (values['checked-secrets'] || values.ref !== undefined)) return '--ref and --checked-secrets are only valid with takeover apply';
  if (values.yes && !['apply', ...SWITCHES].includes(command)) return '--yes is only valid with takeover apply, takeover switch and takeover back';
  if (values.ref !== undefined && !isExactRef(values.ref)) return '--ref: an exact version (v1.2.3) or a whole commit SHA; a moving tag or a branch would change what runs in the project';
  if (command !== 'plan' && values.approvals !== undefined) return '--approvals is only valid with takeover plan';
  if (command !== 'compare' && (values.limit ?? values.pull) !== undefined) return '--limit and --pull are only valid with takeover compare';
  if (values.limit !== undefined && values.pull !== undefined) return '--limit and --pull cannot be used together';
  if (values.limit !== undefined && !(prNumber(values.limit) <= MAX_LIMIT && prNumber(values.limit))) return `--limit: a number from 1 to ${MAX_LIMIT}`;
  if (values.pull !== undefined && !prNumber(values.pull)) return '--pull: the number of a pull request';
  return values.language && !isLanguage(values.language) ? `unknown language: ${values.language}` : null;
}

export async function main(argv, { env = process.env, fetchImpl, write = (s) => console.log(s), ...deps } = {}) {
  const { values, positionals, error } = parse(argv, OPTIONS);
  const problem = error ?? problemOf(positionals, values);
  if (problem) { write(`${problem}\nusage:\n  ${USAGE}`); return 2; }
  const given = readAnswers(values.answers);
  if (given.error) { write(given.error); return 2; }
  let root;
  try { root = realRoot(rootOf(values, env)); } catch (e) { write(e.message); return 2; }
  if (positionals[0] === 'remove') return remove(root, values, write);
  if (SWITCHES.includes(positionals[0])) return hand(root, positionals, values, { env, fetchImpl, write, ...deps });
  if (positionals[0] === 'compare') return compare(root, values, { env, fetchImpl, write });
  const answers = { ...(values.language ? { language: values.language } : {}), ...given.answers };
  if (positionals[0] === 'apply') return apply(root, answers, values, write);
  const plan = planFolder(root, answers);
  if (plan.state !== 'empty') plan.approvals = plannedApprovals(root, plan, readList(values.approvals));
  if (values.json) { write(JSON.stringify(plan, null, 2)); return 0; }
  for (const line of planLines(plan, values.language ?? given.answers.language ?? languageOf(root))) write(line);
  return 0;
}
