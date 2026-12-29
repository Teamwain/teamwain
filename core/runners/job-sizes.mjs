// core/runners/job-sizes.mjs — T280 (#1641): which job fits the small GitHub machine (`ubuntu-slim`: a third of the price, 1 CPU, 5 GB, a container without Docker, 15 minutes at most).
// ONE list: every job of the reusable workflows (`<file without the teamwain prefix> › <job>`) and every direct job of the caller templates (`template/<file> › <job>`) is in SMALL_JOBS or LARGE_JOBS;
// a job in neither, or a small one with a longer limit, fails core/runners/__tests__/job-sizes.test.mjs.
// How it is used: the roles `runners.control`, `runners.hosted` and `runners.deploy` set to exactly `ubuntu-slim` mean "small where the job fits": a caller whose key also drives a large job is rendered with `ubuntu-24.04` (`fitRunners`).
// Any other value (your own server, another label) and the roles gate / light are rendered exactly as they are written in the config.
export const SMALL_RUNNER = 'ubuntu-slim';
export const STANDARD_RUNNER = 'ubuntu-24.04';
/** What a NEW project gets (`starterConfig` of core/init/init.mjs). Live trial of 29 December 2026: the same push cost 2.4x less
 *  on the small machine; the gate cost the same there and a person waited 3.5x longer, so `gate` stays on the standard one. An existing project keeps what it has. */
export const NEW_PROJECT_RUNNERS = Object.freeze({ control: SMALL_RUNNER, gate: STANDARD_RUNNER, deploy: SMALL_RUNNER, hosted: SMALL_RUNNER });
/** The roles the list decides about. */
export const SIZED_ROLES = Object.freeze(['control', 'hosted', 'deploy']);

/** The small machine is about three times slower, so a job belongs there only when three times its time still ends far below 15 minutes: its own limit is at most this, or it is in LONGER_LIMIT with the reason. */
export const ROOMY_MINUTES = 10;
export const LONGER_LIMIT = Object.freeze({
  'batch.yml › verify': 'on runners.light since the beginning', 'batch.yml › prepare': 'on runners.light since the beginning',
  'prompt-label-sync.yml › sweep': 'only waits for answers of the GitHub API, a slower processor changes nothing',
});
/** Small: only talks to the GitHub API or handles files with git / Node (never builds the app of a person: how long that takes we do not know), needs no Docker and no browser. */
export const SMALL_JOBS = Object.freeze({
  'ack.yml': 'ack', 'ai-stall.yml': 'stall', 'approve.yml': 'check apply', 'agent-session.yml': 'prepare claim', 'agent-session-google.yml': 'prepare claim', 'b-request.yml': 'request', 'b-tap.yml': 'tap',
  'batch.yml': 'verify prepare push_wf decide0 decide1 decide2 report', 'brake-train.yml': 'brake', 'canary.yml': 'canary', 'captain.yml': 'guard plan', 'captain-after.yml': 'after_merge report',
  'codex-session.yml': 'prepare claim', 'day-summary.yml': 'summary', 'dead-code.yml': 'report', 'deploy-admin-fn.yml': 'guard environment-check approval smoke-http notify', 'deploy-command.yml': 'gate environment-check after',
  'deploy-functions.yml': 'rollback-gate smoke-http after', 'deploy-hosting-rollback.yml': 'guard environment-check smoke', 'deploy-hosting.yml': 'smoke-web notify', 'deploy-manual-gate.yml': 'guard environment-check approve stamp',
  'deploy-new-fn.yml': 'guard environment-check approval smoke-http notify', 'deploy-rules.yml': 'guard environment-check approval notify', 'flake-hunt.yml': 'report', 'help.yml': 'help explain', 'hotfix.yml': 'hotfix',
  'master-health.yml': 'decide report', 'mobile-release-reply-tap.yml': 'request check answer tag', 'mobile-release-request.yml': 'request', 'mobile-release-tap.yml': 'tap tag', 'mobile-release-trial-tap.yml': 'look open check answer',
  'newfn-request.yml': 'check request', 'newfn-tap.yml': 'tap settle', 'night-summary.yml': 'summary', 'office.yml': 'check record', 'pr-health.yml': 'health', 'prompt-label-sync.yml': 'sync sweep', 'review-record.yml': 'record',
  'security-probe.yml': 'issue', 'setup-check.yml': 'check', 'ship-one.yml': 'route verify prepare prepare_wf finish', 'ship-workflows.yml': 'verify merge merge_r1 merge_r2 close report', 'takeover-compare.yml': 'compare',
  'takeover-inspect.yml': 'inspect', 'unblock-on-push.yml': 'unblock ready', 'undo.yml': 'undo', 'update-automerge.yml': 'automerge', 'update.yml': 'prepare render update', 'window.yml': 'guard run',
  'template/ack.yml': 'gate', 'template/agent-session.yml': 'tests', 'template/agent-session-google.yml': 'tests', 'template/app-build.yml': 'profile eas', 'template/app-preview.yml': 'profile', 'template/app-schedule.yml': 'profile report',
  'template/app-walk.yml': 'save', 'template/backend-keepalive.yml': 'profile keepalive', 'template/backend-migrate.yml': 'profile plan', 'template/codex-session.yml': 'tests', 'template/deploy-pages.yml': 'installed deploy announce open',
  'template/dispatch-tick.yml': 'gate', 'template/master-health.yml': 'installed', 'template/pr-preview-cleanup.yml': 'cleanup redeploy', 'template/pr-preview.yml': 'gate publish announce open', 'template/repomap.yml': 'repomap',
  'template/trial-place.yml': 'who move mark',
});

const GATE = 'installs the project and runs its checks (its own limit is up to 150 minutes; a check may need Docker or a browser)';
const DEPLOY = 'puts the app out with the tools of the cloud; its own limit is over 10 minutes';
const ROOM = 'its own limit is 15 minutes, so on a machine three times slower it would have no reserve';
const WAITS = 'waits for another run longer than 15 minutes';
const AI = 'a whole AI session, up to 60 minutes';
const BUILD = 'builds the app (memory, build tools)';
const GCLOUD = 'needs the tools of Google Cloud, not verified on the small machine';
/** Large: job -> [the input of the workflow its machine comes from, why]. */
export const LARGE_JOBS = Object.freeze({
  'agent-session.yml › agent': ['runs-on', AI], 'agent-session-google.yml › agent': ['runs-on', AI], 'codex-session.yml › codex': ['runs-on', AI],
  'b-tap.yml › captain': ['runs-on-hosted', WAITS], 'batch.yml › finish': ['runs-on-hosted', WAITS], 'ship-one.yml › await_wf': ['runs-on-hosted', WAITS], 'newfn-tap.yml › run': ['runs-on-hosted', WAITS],
  'mobile-release-reply-tap.yml › watch': ['runs-on-hosted', WAITS], 'mobile-release-tap.yml › watch': ['runs-on-hosted', WAITS],
  'codex-login.yml › login': ['runs-on-hosted', 'waits up to 40 minutes for a person who signs in'], 'dispatch-tick.yml › tick': ['runs-on-hosted', 'the Dispatcher tick may take 25 minutes'],
  'office.yml › work': ['runs-on-hosted', 'sets the office of a company up, up to 45 minutes'], 'nightly.yml › nightly': ['runs-on', 'eight tasks of the night one after another, up to 60 minutes'],
  'agent-session.yml › publish': ['runs-on-hosted', ROOM], 'agent-session-google.yml › publish': ['runs-on-hosted', ROOM], 'codex-session.yml › publish': ['runs-on-hosted', ROOM],
  'branches-cleanup.yml › cleanup': ['runs-on', ROOM], 'security-probe.yml › probe': ['runs-on', ROOM],
  'fingerprints-check.yml › verify': ['runs-on', 'the caller sets its limit; reads every function of the project'],
  'batch-gate.yml › gate': ['gate-runs-on', GATE], 'dead-code.yml › scan': ['gate-runs-on', GATE], 'deploy-manual-gate.yml › gate': ['gate-runs-on', GATE], 'flake-hunt.yml › hunt': ['gate-runs-on', GATE],
  'master-health.yml › gate': ['gate-runs-on', GATE], 'ship-one.yml › gate': ['gate-runs-on', GATE], 'ship-workflows.yml › gate_r1': ['gate-runs-on', GATE], 'ship-workflows.yml › gate_r2': ['gate-runs-on', GATE],
  'ci-manual.yml › build': ['runs-on', GATE], 'pr-tests.yml › pr-tests': ['runs-on', GATE], 'rules-tests.yml › rules-tests': ['runs-on', GATE], 'deploy-rules.yml › test': ['runs-on-test', GATE],
  'deploy-admin-fn.yml › iam-preflight': ['runs-on', GCLOUD], 'deploy-new-fn.yml › iam-preflight': ['runs-on', GCLOUD],
  ...Object.fromEntries(['deploy-admin-fn.yml › deploy', 'deploy-admin-fn.yml › records', 'deploy-command.yml › deploy', 'deploy-functions.yml › deploy', 'deploy-functions.yml › records', 'deploy-functions.yml › rollback',
    'deploy-hosting.yml › deploy', 'deploy-new-fn.yml › deploy', 'deploy-new-fn.yml › records', 'deploy-prod-read.yml › read', 'deploy-rules.yml › diff',
    'deploy-rules.yml › deploy'].map((id) => [id, ['runs-on-deploy', DEPLOY]])),
  'deploy-hosting-rollback.yml › plan': ['runs-on-deploy', GCLOUD], 'deploy-hosting-rollback.yml › rollback': ['runs-on-deploy', GCLOUD],
  'template/app-build.yml › flutter': ['runs-on', BUILD], 'template/app-build.yml › android': ['runs-on', BUILD], 'template/app-build.yml › python': ['runs-on', BUILD], 'template/app-build.yml › ios': ['runs-on', 'needs macOS'],
  'template/app-preview.yml › preview': ['runs-on', BUILD], 'template/app-preview.yml › preview-flutter': ['runs-on', BUILD], 'template/pr-preview.yml › build': ['runs-on', BUILD], 'template/deploy-pages.yml › build': ['runs-on', BUILD],
  'template/app-schedule.yml › run': ['runs-on', 'runs the script of the project, up to 20 minutes'], 'template/app-walk.yml › walk': ['runs-on', 'needs the Chrome of the standard machine'],
  'template/backend-migrate.yml › apply': ['runs-on', 'changes the live database: not on a machine nobody has tried it on'],
});

/** Reusable workflow -> the ones it calls and hands its machines to (a test compares it with the files). */
export const CALLS = Object.freeze({
  'captain.yml': ['captain-after.yml'], 'captain-after.yml': ['ship-one.yml', 'b-request.yml', 'newfn-request.yml', 'batch.yml'], 'batch.yml': ['batch-gate.yml'], 'codex-session.yml': ['agent-session.yml'],
});
/** `teamwain-lib-help.yml` -> `help.yml`: the name used in the lists. */
export const shortName = (file) => file.replace(/^teamwain-(?:lib-)?/, '');
const reach = (file) => [file, ...(CALLS[file] ?? []).flatMap(reach)];
/** The large jobs whose machine comes from `input` when a caller starts the workflow `file`. */
export const largeBehind = (file, input) => reach(file).flatMap((f) => Object.keys(LARGE_JOBS).filter((id) => id.startsWith(`${f} › `) && LARGE_JOBS[id][0] === input));

const isExactly = (value, label) => { const l = [].concat(value ?? []); return l.length === 1 && l[0] === label; };
const PLACEHOLDER = Object.freeze({ control: '__RUNS_ON_CONTROL__', hosted: '__RUNS_ON_HOSTED__', deploy: '__RUNS_ON_DEPLOY__' });
/** The limit written into a direct job of a template that has none (such a job reads one setting). */
const DIRECT_LIMIT = 10;

/**
 * The template text with the standard machine written in where a sized role is `ubuntu-slim` and the key drives a large job; everything else stays a placeholder.
 * A direct job without a limit of its own gets one written out (the templates are frozen inside a version, and a project without `ubuntu-slim` keeps its bytes).
 * @param {string} text template of a caller workflow  @param {object} values placeholder -> JSON of the label(s)  @param {string} name `workflows/<file>`
 */
export function fitRunners(text, values, name) {
  const roles = SIZED_ROLES.filter((r) => values[PLACEHOLDER[r]] !== undefined && isExactly(JSON.parse(values[PLACEHOLDER[r]]), SMALL_RUNNER));
  if (roles.length === 0) return text;
  const file = name.split('/').at(-1);
  return text.split(/^(?= {2}[A-Za-z0-9_-]+:[ \t]*(?:#.*)?$)/m).map((block) => {
    const job = /^ {2}([A-Za-z0-9_-]+):/.exec(block)?.[1];
    const callee = /^ {4}uses:[^\n]*\/\.github\/workflows\/([A-Za-z0-9_-]+\.yml)@/m.exec(block)?.[1];
    return roles.reduce((out, role) => out.replace(new RegExp(`^( +)([a-z-]*runs-on[a-z-]*)(:[ \\t]*'?)${PLACEHOLDER[role]}`, 'gm'), (whole, indent, input, sep) => {
      const large = callee ? largeBehind(shortName(callee), input).length > 0 : Object.hasOwn(LARGE_JOBS, `template/${file} › ${job}`);
      if (large) return `${indent}${input}${sep}${JSON.stringify(STANDARD_RUNNER)}`;
      return callee || /^ {4}timeout-minutes:/m.test(block) ? whole : `${indent}timeout-minutes: ${DIRECT_LIMIT}\n${whole}`;
    }), block);
  }).join('');
}

/** The sized roles an existing project still has on the old default machine: `sync` offers the small one and changes nothing by itself. A public project pays for neither, so it gets no offer. */
export function rolesToOffer(config) {
  if (config?.project?.private === false) return [];
  return SIZED_ROLES.filter((r) => isExactly(config?.runners?.[r] ?? STANDARD_RUNNER, STANDARD_RUNNER));
}
