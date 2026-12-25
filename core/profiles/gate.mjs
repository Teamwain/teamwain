// core/profiles/gate.mjs — the profile gate (T14d, issue #318; design: docs/rozhodnuti/2026-12-14-poradce-a-profily.md § 6, decision D1).
// The template carries the SUPERSET of workflows for every profile; a profile workflow starts with a light job that reads `app.profile` of the config of the
// default branch and says `on=true|false`. Out of its profile the following jobs are skipped and the run stays green. The profile is never an input of the rendering.
// Pure functions only: the CLI is scripts/workflows/profile-gate.mjs, the job pattern core/init/workflows.mjs, the doctor check core/doctor/checks-app-profile.mjs.
import { CONFIG_PROFILE_IDS, DEFAULT_PROFILE } from './catalog.mjs';

/** Repository variable of the fast path: set = a run out of the profile does not even start a runner. Optional; the config stays the source of truth (doctor compares them). */
export const PROFILE_VARIABLE = 'TEAMWAIN_PROFILE';
/** Name of the run-task task and of its output. */
export const GATE_TASK = 'profile-gate';
export const GATE_OUTPUT = 'on';
/** Most IDs one gate may list (every config profile once). */
const MAX_IDS = CONFIG_PROFILE_IDS.length;

/**
 * The `--for` list of a gate: comma separated config profile IDs (`unsure` is never stored, so it is not a valid gate value).
 * An unknown, empty or repeated ID is an error, never a silent "off": a typo would otherwise switch a workflow off for good without anybody noticing.
 * @returns {{ ok: true, ids: string[] } | { ok: false, reason: string }}
 */
export function parseForList(text) {
  if (typeof text !== 'string' || text.length === 0) return { ok: false, reason: 'the --for list is empty' };
  if (text.length > 200) return { ok: false, reason: 'the --for list is too long' };
  const ids = text.split(',');
  if (ids.length > MAX_IDS) return { ok: false, reason: `the --for list has more than ${MAX_IDS} items` };
  for (const id of ids) {
    if (!CONFIG_PROFILE_IDS.includes(id)) return { ok: false, reason: `unknown profile in --for: ${JSON.stringify(id.slice(0, 40))} (known: ${CONFIG_PROFILE_IDS.join(', ')})` };
  }
  if (new Set(ids).size !== ids.length) return { ok: false, reason: 'a profile is repeated in --for' };
  return { ok: true, ids };
}

/** The profile a validated config builds: `app.profile`, else the default profile (a config without the section = the beginner default, today's behaviour). */
export function activeProfile(config) {
  const p = config?.app?.profile;
  return typeof p === 'string' && CONFIG_PROFILE_IDS.includes(p) ? p : DEFAULT_PROFILE;
}

/** `{ on, profile }`: is the workflow that lists `ids` meant for the project of this config? */
export function gateDecision(config, ids) {
  const profile = activeProfile(config);
  return { on: ids.includes(profile), profile };
}

/**
 * Does the repository variable agree with the config? `''` / missing = the fast path is off (fine).
 * A different value is a real fault, not cosmetics: the workflows of the REAL profile would be skipped before the gate ever reads the config.
 * @returns {null | { kind: 'unknown' | 'mismatch', profile: string }}
 */
export function variableProblem(value, config) {
  if (value === undefined || value === null || value === '') return null;
  const profile = activeProfile(config);
  if (!CONFIG_PROFILE_IDS.includes(value)) return { kind: 'unknown', profile };
  return value === profile ? null : { kind: 'mismatch', profile };
}
