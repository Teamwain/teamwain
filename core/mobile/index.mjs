// core/mobile/index.mjs: the core of releasing a mobile app: numbers, states, honest summary (T95c1, #912). Pure logic: it starts, tags and sends nothing.
// core/train/cli/mobile-release.mjs (T95c2, #924) uses the tags, the checks and the summary, core/mobile/trial.mjs (T95d1, #925) the move to `ceka-na-odeslani`.
// NOT-WIRED(#902): `nextVersion`, `canSubmit` and the deadlines wait for the sending to the stores.
export { PLATFORMS } from './constants.mjs';
export { nextVersion, bumpVersion } from './version.mjs';
export { nextTag } from './tag.mjs';
export { STATE, STATES, TRANSITIONS, advance } from './states.mjs';
export { stateFromChecks } from './checks.mjs';
export { summarize, summaryText, questionText, buildText } from './summary.mjs';
export { canSubmit } from './submit.mjs';
export { DEADLINES, deadlinesFor } from './deadlines.mjs';
