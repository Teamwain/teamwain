// core/init/takeover-parts.mjs — T94j (#965): which part of a taken-over project a rendered file belongs to, and the own switch of the workflows that merge, deploy or clean up. Pure.
import { CAPTAIN_VARIABLE, PART_SWITCHES, partIsOn } from '#core/config/takeover.mjs';

/** Every caller template belongs to one part. A template that is not here is never installed in a taken-over project (a test names the missing ones). */
export const WORKFLOW_PARTS = Object.freeze({
  checks: ['pr-tests.yml', 'master-health.yml', 'ci-manual.yml', 'rules-tests.yml', 'fingerprints-check.yml', 'security-probe.yml'],
  reports: ['day-summary.yml', 'flake-hunt.yml'], // a template with any right to write does not belong here (a test reads the rights)
  issues: ['dead-code.yml', 'help.yml'], // only opens, comments and closes issues of its own (a test reads the scripts)
  updates: ['update.yml'],
  cleanup: ['teamwain-nightly.yml', 'branches-cleanup.yml', 'pr-health.yml', 'prompt-label-sync.yml', 'night-summary.yml', 'canary.yml'],
  dispatch: ['dispatch-tick.yml', 'agent-session.yml', 'agent-session-google.yml', 'codex-session.yml', 'codex-login.yml', 'ack.yml', 'ai-stall.yml', 'repomap.yml'],
  merge: ['captain.yml', 'ship-workflows.yml', 'b-tap.yml', 'review-record.yml', 'unblock-on-push.yml', 'brake-train.yml', 'deploy-manual-gate.yml', 'update-automerge.yml', 'undo.yml', 'approve.yml'],
  deploy: ['window.yml', 'hotfix.yml', 'deploy-functions.yml', 'deploy-hosting.yml', 'deploy-hosting-rollback.yml', 'deploy-rules.yml', 'deploy-new-fn.yml', 'deploy-admin-fn.yml', 'deploy-prod-read.yml', 'deploy-command.yml', 'deploy-pages.yml',
    'newfn-request.yml', 'newfn-tap.yml', 'pr-preview.yml', 'pr-preview-cleanup.yml', 'app-walk.yml', 'app-build.yml', 'app-preview.yml', 'app-schedule.yml', 'backend-migrate.yml', 'backend-keepalive.yml',
    'mobile-release-request.yml', 'mobile-release-tap.yml', 'mobile-release-reply-tap.yml', 'mobile-release-trial-tap.yml', 'office.yml', 'trial-place.yml'],
});
/** Installed only by their own switch in the settings (`takeover.compare`), whatever the parts are. */
export const OWN_SWITCH = Object.freeze(['takeover-compare.yml']);
/** Never in a taken-over project: it leads a person through the installation of a new one, step by step, merging included; the inspection a person adds by hand before the takeover; and the one small job after
 *  a push (T281, #1642): it does the work of several parts and each of them is switched on alone, so there every file keeps its own trigger (core/init/after-push.mjs). */
export const NEVER = Object.freeze(['setup-check.yml', 'teamwain-inspect.yml', 'after-push.yml']);
/** Its library workflow takes the switch as an input: while it is off, also the scheduled run only rehearses. */
const REHEARSES = Object.freeze(['branches-cleanup.yml', 'teamwain-nightly.yml']);
/** Their library workflows have a `concurrency` group of their own and take its prefix as an input. */
const INNER_GROUP = Object.freeze(['newfn-tap.yml', 'mobile-release-tap.yml', 'mobile-release-reply-tap.yml']);
/** The brake only stops the train, so it works even while its part is switched off. */
const NO_SWITCH = Object.freeze(['brake-train.yml']);
/** These two pass the name of the switch on: their library workflow reads it itself. */
const TRAIN = Object.freeze(['captain.yml', 'window.yml']);

/** Other files: template name or its start -> part. The first match counts. */
const FILE_PARTS = Object.freeze([
  ['server/release-timer/', 'merge'], ['server/pulse/', 'reports'], ['server/', 'dispatch'], ['core/runners/', 'dispatch'], ['routines/', 'dispatch'], ['connect/', 'dispatch'], ['hooks/', 'dispatch'], ['settings.json', 'dispatch'],
  ['issue-forms/', 'dispatch'], ['blocks/', 'dispatch'], ['dependabot.yml', 'updates'], ['rules/deploy-', 'deploy'],
  ['rules/proverene-weby', 'dispatch'], // T104: the permission stands in settings.json, so the rule that says "only to read" comes and goes with it
]);

/** `never` | `compare` | `base` (settings data, rules, instructions: they start nothing) | one of TAKEOVER_PARTS. */
export function partOf(template) {
  if (template.startsWith('workflows/')) {
    const file = template.slice('workflows/'.length);
    if (OWN_SWITCH.includes(file)) return 'compare';
    return Object.keys(WORKFLOW_PARTS).find((part) => WORKFLOW_PARTS[part].includes(file)) ?? 'never';
  }
  return FILE_PARTS.find(([start]) => template.startsWith(start))?.[1] ?? 'base';
}

/** May this template be rendered into the project at all? */
export const templateIsOn = (config, template) => { const part = partOf(template); return ['compare', 'base'].includes(part) || partIsOn(config, part); };

/**
 * The plan of a taken-over project: files of the parts that are off are left out, and the base files are only kept up to date when the takeover wrote them (`knownOnly`), never added.
 * @param {{ path: string, template: string }[]} files @param {{ path: string, part: string }[]} off workflows left out before rendering
 */
export function onlySwitchedOn(config, files, off) {
  const on = [];
  const out = [...off];
  for (const f of files) {
    if (!templateIsOn(config, f.template)) out.push({ path: f.path, part: partOf(f.template) });
    else on.push(partOf(f.template) === 'base' ? { ...f, knownOnly: true } : f);
  }
  return { files: on, off: out };
}

const TRAIN_ONLY_RE = /^ {4}# T107B: the summary of the train[^\n]*\n {4}if: [^\n]*\n/m;
const JOB = /^ {2}[A-Za-z_][\w-]*:\s*(?:#.*)?$/;
const DRY_RUN_INPUT = /^ {6}dry_run:\n(?: {8}.*\n)*? {8}type: boolean$/m;

/** Every job of the workflow runs only when `condition` holds; a condition the job already has stays (both must hold). */
function gateJobs(text, condition, name) {
  const lines = text.split('\n');
  const start = lines.indexOf('jobs:');
  const heads = lines.flatMap((l, i) => (start >= 0 && i > start && JOB.test(l) ? [i] : []));
  if (!heads.length) throw new Error(`${name}: no job found, the switch of the taken-over project cannot be put in`);
  for (const [n, head] of heads.entries()) {
    const at = lines.findIndex((l, i) => i > head && i < (heads[n + 1] ?? lines.length) && /^ {4}if:/.test(l));
    if (at < 0) { lines[head] += `\n    if: \${{ ${condition} }}`; continue; }
    const has = /^ {4}if: (?:\$\{\{ (.+) \}\}|([^$#>|][^#]*))$/.exec(lines[at]);
    if (!has) throw new Error(`${name}: the condition of a job has an unknown shape, the switch of the taken-over project cannot be put in`);
    lines[at] = `    if: \${{ (${condition}) && (${has[1] ?? has[2]}) }}`;
  }
  return lines.join('\n');
}

/** One more input for the called library workflow (the first one: only the nightly run calls two, and its second job, the flake hunt, has no switch). */
function pass(text, name, input) {
  if (text.match(/^ {4}with:$/gm)?.length !== (name.endsWith('teamwain-nightly.yml') ? 2 : 1)) throw new Error(`${name}: the caller has no single \`with:\`, the settings of the taken-over project cannot be passed on`);
  return text.replace(/^ {4}with:$/m, `    with:\n      ${input}`);
}

/**
 * Our own `concurrency` groups. GitHub keeps one waiting run per group (or cancels the running one), so a run of ours, even one whose jobs are all skipped, would cancel a run of the older automation
 * that uses the same name. The start is not the one of the groups inside the library workflows (`teamwain-`): a caller in the group of the workflow it calls is cancelled by GitHub.
 */
const ownGroups = (text) => text.replace(/^( {2}| {6})group: (?!teamwain-)(\S.*)$/gm, '$1group: teamwain-own-$2');
/** The first line of every workflow in a taken-over project: core/init/takeover-state.mjs knows it when the settings and the manifest are lost. */
export const TAKEOVER_STAMP = '# teamwain:taken-over v1 - the project keeps its own automation; keep this line';

/**
 * A caller for a taken-over project. In the parts with a switch no job starts until the variable is `true` (a missing or another value = off); only a rehearsal started by hand goes through.
 */
export function forTakenOver(text, file, name = file) {
  const variable = PART_SWITCHES[partOf(`workflows/${file}`)];
  let own = `${TAKEOVER_STAMP}\n${ownGroups(text)}`;
  if (INNER_GROUP.includes(file)) own = pass(own, name, 'group-prefix: teamwain-');
  // T107B: a taken-over project gets the daily summary by its part `reports`; RELEASE_TRAIN_ENABLED there belongs to its older automation and says nothing about us
  if (file === 'day-summary.yml') own = own.replace(TRAIN_ONLY_RE, '');
  if (!variable || NO_SWITCH.includes(file)) return own;
  const on = `vars.${variable} == 'true'`;
  if (REHEARSES.includes(file)) return pass(own, name, `live: \${{ ${on} && 'true' || 'false' }}`);
  const rehearsal = DRY_RUN_INPUT.test(text) ? " || (github.event_name == 'workflow_dispatch' && inputs.dry_run)" : '';
  own = gateJobs(own.replaceAll(CAPTAIN_VARIABLE, variable), `${on}${rehearsal}`, name);
  return TRAIN.includes(file) ? pass(own, name, `enabled-variable: ${variable}`) : own;
}
