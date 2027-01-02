// core/doctor/checks-takeover.mjs — T94j (#965): a taken-over project keeps its own automation, so doctor checks and advises only the parts a person switched on (`takeover.parts`), and it says
// when two automations could merge. Offline: facts only. Online: GET of two variables and of the states of the workflows. In a project that was not taken over nothing here does anything.
import { CAPTAIN_VARIABLE, PART_SWITCHES, TAKEOVER_PARTS, isTakenOver, partIsOn, switchOf } from '#core/config/takeover.mjs';
import { WORKFLOW_PARTS } from '#core/init/takeover-parts.mjs';
import { readWorkflowStates } from './checks-inactivity.mjs';
import { teamwainPins } from './checks-gate.mjs';
import { error, info, warn } from './finding.mjs';
import { trOf } from './msg.mjs';
import { withoutComments } from './yaml-lite.mjs';

/** Checks (their id, offline and online) whose advice belongs to a part: skipped while the part is off. A check that is not here always runs. */
const CHECK_PARTS = Object.freeze({
  updates: ['dependabot'],
  dispatch: ['dispatch-mode', 'ai-start', 'online-ai-start', 'sched-worker', 'sessions-codex', 'sessions-routines', 'sessions-agent-cli', 'sessions-copilot', 'sessions-accounts', 'session-bots', 'online-codex', 'online-copilot', 'online-dispatch', 'online-hourly'],
  merge: ['gate', 'release-timer', 'tap-files', 'after-merge', 'preinstall-dir', 'reviewer-b-account', 'online-merge-secrets', 'online-batch', 'online-main-lock', 'online-undo', 'online-team', 'runners-cost', 'online-visibility'],
  deploy: ['endpoints-applicable', 'deploy-wif', 'deploy-names', 'deploy-command', 'deploy-pages', 'deploy-first-run', 'hosting', 'approval-environment', 'build', 'build-recipe', 'app-profile', 'mobile-release', 'backend-supabase', 'online-deploy'],
});
/** Checks that only repeat what `teamwain setup` left undone; it does not run in a taken-over project. */
const SETUP_ONLY = Object.freeze(['online-setup-secrets']);

/** Does the check say anything useful about this project? */
export function checkApplies(config, id) {
  if (!isTakenOver(config)) return true;
  const part = Object.keys(CHECK_PARTS).find((p) => CHECK_PARTS[p].includes(id));
  return !SETUP_ONLY.includes(id) && (!part || partIsOn(config, part));
}

/** Signs that a workflow merges pull requests. One that only starts a script of the project shows nothing, except the switch or the queue of an older release train. */
const MERGES = [/\bgh\s+pr\s+merge\b/, /\/pulls\/[^\s'"]+\/merge\b/, /\bpulls\.merge\b/, /\b(?:enablePullRequestAutoMerge|mergePullRequest)\b/, /\buses:\s*['"]?(?:pascalgn\/automerge-action|peter-evans\/enable-pull-request-automerge)@/,
  /^\s*group:\s*['"]?release-train['"]?\s*$/m];
const TRAIN_SWITCH = new RegExp(`\\bvars\\.${CAPTAIN_VARIABLE}\\b`);
const DIR = '.github/workflows/';

/** Names of the installed Teamwain workflows: they call us, or `sync` tracks them. */
export function ourWorkflows({ workflows, manifest }) {
  const calling = new Set(teamwainPins(workflows).map((p) => p.file));
  return Object.keys(workflows).filter((f) => calling.has(f) || manifest?.files?.[DIR + f]);
}

/** Workflows of the project itself that merge: `[{ file, byTrainSwitch }]`; `byTrainSwitch` = it waits for CAPTAIN_VARIABLE, so it stands still without it. */
export function ownMergers(facts) {
  const ours = ourWorkflows(facts);
  return Object.entries(facts.workflows).filter(([f]) => !ours.includes(f)).map(([file, text]) => ({ file, text: withoutComments(text) }))
    .filter(({ text }) => TRAIN_SWITCH.test(text) || MERGES.some((re) => re.test(text))).map(({ file, text }) => ({ file, byTrainSwitch: TRAIN_SWITCH.test(text) }));
}

/** The template of an installed workflow of ours: by the library it calls, else by its name. */
const templateOf = (file, text) => /\/teamwain-lib-([a-z0-9-]+\.yml)@/.exec(withoutComments(text))?.[1] ?? file;
/** Our installed workflows of `merge` or `deploy`. */
export const filesOfPart = (facts, part) => ourWorkflows(facts).filter((f) => WORKFLOW_PARTS[part].includes(templateOf(f, facts.workflows[f])));
/** Of them, the ones that do not wait for the switch of the part: the variable would not stop them. The brake never waits. */
export const withoutSwitch = (facts, part) => filesOfPart(facts, part).filter((f) => PART_SWITCHES[part] && templateOf(f, facts.workflows[f]) !== 'brake-train.yml' && !withoutComments(facts.workflows[f]).includes(`vars.${PART_SWITCHES[part]}`));
const list = (files) => files.join(', ');
/** Our templates that really merge. */
const OUR_MERGERS = Object.freeze(['captain.yml', 'ship-workflows.yml', 'update-automerge.yml']);
/** Two mergers are possible: ours is installed and the project has its own. */
function twoMergers(facts) {
  const ours = filesOfPart(facts, 'merge').filter((f) => OUR_MERGERS.includes(templateOf(f, facts.workflows[f])));
  const own = ownMergers(facts);
  return ours.length && own.length ? { ours, own } : null;
}

export function checkTakeover(facts) {
  const { config } = facts;
  if (!isTakenOver(config)) return [];
  const t = trOf(facts);
  const [on, off] = [true, false].map((want) => TAKEOVER_PARTS.filter((p) => partIsOn(config, p) === want).join(', ') || '-');
  const out = [info('takeover', t('doctor.takeover.state', { on, off }))];
  const loose = Object.keys(PART_SWITCHES).flatMap((part) => withoutSwitch(facts, part));
  if (loose.length) out.push(error('takeover-switch', t('doctor.takeover.noOwnSwitch', { files: list(loose) })));
  const both = twoMergers(facts);
  if (both) out.push(warn('takeover-two-merges', t('doctor.takeover.twoMerges', { foreign: list(both.own.map((o) => o.file)), ours: list(both.ours), name: switchOf(config, 'merge') })));
  return out;
}

/** Online: do both really run now? Ours by its variable; the project's own while its workflow is not switched off on GitHub and, when it waits for CAPTAIN_VARIABLE, that is `true`. What cannot be read is a warning. */
export async function checkTakeoverOnline(gh, facts) {
  const both = isTakenOver(facts.config) ? twoMergers(facts) : null;
  if (!both) return [];
  const t = trOf(facts);
  const { repo } = facts.config.project;
  const name = switchOf(facts.config, 'merge');
  const url = `https://github.com/${repo}/settings/variables/actions`;
  const unreadable = (what, e) => [warn('takeover-two-merges', t('doctor.takeover.unreadable', { what: t(what), status: e?.status ?? String(e?.message ?? e).slice(0, 60), name, url }))];
  const isTrue = async (variable) => { try { return String((await gh.call('GET', `/repos/${repo}/actions/variables/${variable}`))?.value).trim().toLowerCase() === 'true'; } catch (e) { if (e?.status === 404) return false; throw e; } };
  let trainOn;
  try { if (!await isTrue(name)) return []; trainOn = await isTrue(CAPTAIN_VARIABLE); } catch (e) { return unreadable('doctor.takeover.whatVariables', e); }
  let states;
  try { states = new Map((await readWorkflowStates((m, p) => gh.call(m, p), repo)).map((w) => [w.file, w.state])); } catch (e) { return unreadable('doctor.takeover.whatWorkflows', e); }
  const live = both.own.filter((o) => !String(states.get(o.file) ?? 'active').startsWith('disabled') && (!o.byTrainSwitch || trainOn));
  return live.length ? [error('takeover-two-merges', t('doctor.takeover.twoMergesLive', { foreign: list(live.map((o) => o.file)), name, url }))] : [];
}
