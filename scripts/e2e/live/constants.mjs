// scripts/e2e/live/constants.mjs - T22a (#420): the live test. One source for names, limits and what is expected of each profile.
// The live test renders the project of every profile like the bootstrap does, pushes it to the private repository `tovarna-e2e` and waits for the workflows that profile owns on a REAL runner.
import { CONFIG_PROFILE_IDS } from '#core/profiles/catalog.mjs';

/** The scratch repository of the test (private, empty, only for this). Override with the env variable `E2E_REPO` (tests, a fork of the factory). */
export const E2E_REPO = 'FilHerCZ/tovarna-e2e';
/** Default branch of the scratch repository: the profile gate of the workflows reads `teamwain.config.json` from it, so the profile under test must be on it. */
export const E2E_DEFAULT_BRANCH = 'main';
/** Branches of one run: `e2e/<profile>-<run id>`; the cleanup deletes only refs under this prefix. */
export const BRANCH_PREFIX = 'e2e/';
export const BRANCH_MAX_AGE_DAYS = 7;
/** Repository variable the profile gate reads as the fast path (core/profiles/gate.mjs PROFILE_VARIABLE). */
export const PROFILE_VARIABLE = 'TEAMWAIN_PROFILE';
/** The one issue in the development repository whose comment is updated by every run (the title is the key, the marker the comment). */
export const ISSUE_TITLE = 'Živý test';
export const COMMENT_MARKER = '<!-- teamwain-e2e-live v1 -->';

/** Profiles in the order of the test = the config profile IDs of the catalog (`unsure` is never stored). */
export const PROFILES = CONFIG_PROFILE_IDS;

/**
 * What proves a profile on a real runner: workflow file -> the jobs that must END IN `success`. A job that was skipped is NOT a pass (the gate may have switched it off), see `classify`.
 * Expo has only the preview: `app-build › eas` builds nothing yet and ends red on purpose (T95a, #906), so it proves nothing.
 * The web profiles have no app-build / app-preview job of their own (the gate switches those off), so their proof is the build job of the Pages workflow (`deploy` needs Pages switched on in the repo, not part of the test).
 */
export const CHECKS = Object.freeze({
  'web-pwa': [{ workflow: 'deploy-pages.yml', jobs: ['build'] }],
  'web-auth': [{ workflow: 'deploy-pages.yml', jobs: ['build'] }],
  expo: [{ workflow: 'app-preview.yml', jobs: ['preview'] }],
  flutter: [{ workflow: 'app-build.yml', jobs: ['flutter'] }, { workflow: 'app-preview.yml', jobs: ['preview-flutter'] }],
  'android-kotlin': [{ workflow: 'app-build.yml', jobs: ['android'] }],
  'ios-swift': [{ workflow: 'app-build.yml', jobs: ['ios'] }],
  'python-data': [{ workflow: 'app-build.yml', jobs: ['python'] }],
});

/** Time one profile may take from the push to the last job (ms); a profile past it is `timeout`, never green. */
export const DEFAULT_TIMEOUT_MS = 25 * 60 * 1000;
export const TIMEOUT_MS = Object.freeze({ flutter: 40 * 60 * 1000, 'android-kotlin': 40 * 60 * 1000, 'ios-swift': 45 * 60 * 1000 });
/** Poll with backoff: first wait, growth, ceiling (ms). */
export const POLL = Object.freeze({ firstMs: 5000, factor: 1.5, maxMs: 60000 });
/** A just-pushed workflow file is not dispatchable for a moment (404): how long to keep trying (ms). */
export const DISPATCH_RETRY_MS = 90 * 1000;
/**
 * How many times a dispatched run that GitHub cancelled before it started (superseded in the concurrency group of the workflow, e.g. `pages` of deploy-pages.yml: a newer run - the one started by
 * the finished "Setup checklist" - replaces the PENDING one) is dispatched again. Found by the first live run (#429): a cancelled run has no jobs, the job was judged `missing`.
 */
export const REDISPATCH_MAX = 3;

/** Scenarios of one run (T22c, #453): `profiles` = the render of every profile (T22a), `beginner` = a beginner from the template repository `teamwain-start` to the first preview build. */
export const SCENARIOS = Object.freeze(['profiles', 'beginner', 'skipped-gate']);
/** The beginner scenario: the id in the result table, the profile the minimal answers choose (`web-pwa` = the default of the form, an empty advisor field), the title of the issue that starts the installation. */
export const BEGINNER = Object.freeze({ id: 'beginner', profile: 'web-pwa', language: 'en', trialIssue: 'ne', design: 'none' });
/** Step 1 of the scenario: the bootstrap workflow of the template starts by the OPENED form issue (event `issues`), not by a dispatch. Step 2 (the first preview build) is the Pages build of CHECKS['web-pwa']. */
export const BEGINNER_BOOTSTRAP = Object.freeze({ workflow: 'teamwain-bootstrap.yml', jobs: ['bootstrap'], event: 'issues' });
/** Time the whole scenario (push -> green build) may take (ms); past it the scenario is `timeout`, never green. */
export const BEGINNER_TIMEOUT_MS = 30 * 60 * 1000;
/** T28a (#465): after the first push of the template nothing may go red and no issue may appear within this window (ms); a finished set of runs that stays quiet for the settle time ends the wait earlier. */
export const BEGINNER_QUIET_MS = 3 * 60 * 1000;
export const BEGINNER_QUIET_SETTLE_MS = 60 * 1000;
export const BEGINNER_QUIET = Object.freeze({ workflow: '(first push)', job: 'quiet' });
export const BEGINNER_COMMENT_MARKER = '<!-- teamwain-e2e-live-beginner v1 -->';

/**
 * T30 (#482): the scenario `skipped-gate` proves on a real GitHub what docs/workflows.md used to ask a person to try by hand: a job skipped by `if:` reports Success to a REQUIRED check, so a PR outside the
 * profile is never blocked. The probe workflow has the gate job `profile` (list `[expo]`) and the job `work`; the project of the scratch repository has the profile `web-pwa`.
 * The test creates (and always deletes) ONE ruleset on the default branch of the scratch repository that requires the check `work`; without the right to do that the scenario ends `skipped` with the reason.
 */
export const SKIPPED_GATE = Object.freeze({ id: 'skipped-gate', profile: 'web-pwa', gateList: Object.freeze(['expo']), workflow: 'gate-probe.yml', requiredCheck: 'work', gateJob: 'profile', readme: 'README.md' });
export const RULESET_PREFIX = 'teamwain-e2e-skipped-gate-';
/** Time the whole scenario (two PR runs) may take (ms); past it a phase is `timeout`, never green. */
export const SKIPPED_GATE_TIMEOUT_MS = 15 * 60 * 1000;
export const SKIPPED_GATE_COMMENT_MARKER = '<!-- teamwain-e2e-live-skipped-gate v1 -->';

/** Profiles the test leaves out and why. `ios-swift` needs a macOS runner: only when the development config sets `runners.macos` (a private repository pays macOS minutes). */
export function skippedProfiles(config) {
  const out = {};
  if (!config?.runners?.macos) out['ios-swift'] = 'runners.macos is not set in teamwain.config.json (a macOS runner is paid minutes in a private repository)';
  return out;
}
export const timeoutFor = (profile) => TIMEOUT_MS[profile] ?? DEFAULT_TIMEOUT_MS;
