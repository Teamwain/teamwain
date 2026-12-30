// core/init/after-push.mjs — T281 (#1642): one small job after a push. The files of the small tasks stay installed (started by hand, each is the switch of its task), but the push itself starts only that job.
// A taken-over project has its parts switched on one by one, so there every file keeps its own trigger. So it does where the file with the one job does not stand (edited, own or deleted by the person): the work must
// never disappear without the job that replaces it. Pure.
import { withoutComments } from '#core/doctor/yaml-lite.mjs';

/** Installed without `adapters.deploy: pages`; with it the same job stands behind the build in deploy-pages.yml. A taken-over project never gets it (no part names it). */
export const AFTER_PUSH_WORKFLOW = 'after-push.yml';
export const AFTER_PUSH_PATH = `.github/workflows/${AFTER_PUSH_WORKFLOW}`;
/** The two files that may carry the one job; a project has exactly one of them. */
export const AFTER_PUSH_CARRIERS = Object.freeze([AFTER_PUSH_PATH, '.github/workflows/deploy-pages.yml']);
/** Templates with a trigger of their own between the OWN-PUSH markers. */
export const OWN_PUSH_FILES = Object.freeze(['pr-health.yml', 'prompt-label-sync.yml', 'repomap.yml', 'setup-check.yml']);
/** It keeps its trigger (a pull request closed without a merge) and only leaves a merge into the default branch to the one job. */
const CLEANUP_FILE = 'pr-preview-cleanup.yml';
const NOT_MERGED = " && !(github.event.pull_request.merged == true && github.event.pull_request.base.ref == '__DEFAULT_BRANCH__')";
/** A file whose work the one job does; `sync` says that they start one by one only when one of them is there. */
export const isSmallTask = (path) => [...OWN_PUSH_FILES, CLEANUP_FILE].some((f) => path === `.github/workflows/${f}`);

const BLOCK_RE = /^[ \t]*# OWN-PUSH-BEGIN[^\n]*\n[\s\S]*?^[ \t]*# OWN-PUSH-END[^\n]*\n/m;
const MARKER_RE = /^[ \t]*# OWN-PUSH-(?:BEGIN|END)[^\n]*\n/gm;

export const hasAfterPushFile = (config) => config?.adapters?.deploy !== 'pages';

/** Does this workflow run the one job after a push? A job in a comment, or a file a push does not start, is not it. */
export const runsAfterPush = (text) => { const code = withoutComments(text ?? ''); return /^\s+uses:.*\/teamwain-lib-after-push\.yml@/m.test(code) && /^ {2}push:/m.test(code); };

/** Will the one job stand in the project? `textOf(file)` = the text the file of the plan will have in the project (null = none). */
export const afterPushStands = (planFiles, textOf) => planFiles.some((f) => AFTER_PUSH_CARRIERS.includes(f.path) && runsAfterPush(textOf(f)));

/** The rendering step of plan.mjs; a missing marker is an error naming the file (the task would silently run twice, or never). */
export function prepareOwnPush(text, file, { takenOver, afterPush = true }, name = file) {
  if (file === CLEANUP_FILE) {
    if (!text.includes(NOT_MERGED)) throw new Error(`${name}: the condition that leaves a merge to the one job after a push is missing`);
    return afterPush ? text : text.replace(NOT_MERGED, '');
  }
  if (!OWN_PUSH_FILES.includes(file)) return text;
  if (!BLOCK_RE.test(text)) throw new Error(`${name}: the OWN-PUSH markers are missing, its own trigger after a push cannot be dropped`);
  return takenOver || !afterPush ? text.replace(MARKER_RE, '') : text.replace(BLOCK_RE, '');
}
