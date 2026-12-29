// T6c: the persistence of the Dispatcher state between two scheduled runs of the `actions` mode (the server keeps it on disk). New in teamwain (a generalisation, no upstream file); pure decisions, no file, no network.
// docs/rozhodnuti/T6c-dispecer-actions.md. The tick itself is unchanged: it reads and appends the same state files; this module only decides WHETHER a restored state may be trusted.
// Fail closed: a missing / unreadable / half-saved state = `shadow` (the ledger is the dedupe of the starts - a lost ledger would start the same session twice) until a person confirms it.

/** Version of the marker file written next to the state files in the cache. */
export const MARKER_VERSION = 1;
/** File names inside the cache directory (the state files are stored under their key, never under their configured path). */
export const MARKER_FILE = 'marker.json';
export const CREDS_FILE = 'creds.json';
export const STATE_KEYS = Object.freeze(['ledger', 'metrics', 'control', 'signState', 'vetoLog', 'watch']);

/** Names of the cache entries: one per run and phase; `restore-keys` of the workflow is the common prefix, so the newest entry (post, else pre) wins. */
export const CACHE_PREFIX = 'teamwain-dispatch-state-';

/** Variable names a credentials line must never set (they would change where code is loaded from or what the child may read). */
const DENIED_NAME = /^(PATH|HOME|SHELL|USER|LOGNAME|IFS|PWD|OLDPWD|TMPDIR|CI|ENV|BASH_.*|NODE_.*|NPM_.*|LD_.*|DYLD_.*|GITHUB_.*|RUNNER_.*|ACTIONS_.*|GH_.*|TEAMWAIN_.*)$/;
const LINE = /^([A-Z][A-Z0-9_]{0,63})=(.*)$/;

/**
 * Parses the lines of the server file `dispatch.env` (`NAME=value`, `#` comments, optional quotes around the value, one line per value - a multi-line secret is not supported).
 * @returns {{ env: Record<string,string>, problems: string[] }} problems name a LINE NUMBER and a variable name at most, never a value
 */
export function parseDotenv(text) {
  const env = {};
  const problems = [];
  String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    const m = LINE.exec(line);
    if (!m) { problems.push(`line ${i + 1}: not NAME=value (NAME = capital letters, digits, _)`); return; }
    if (DENIED_NAME.test(m[1])) { problems.push(`line ${i + 1}: the variable ${m[1]} may not be set from the secret`); return; }
    let v = m[2].trim();
    if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) v = v.slice(1, -1);
    env[m[1]] = v;
  });
  return { env, problems };
}

/**
 * How trustworthy the restored state is.
 * @param {{ restored: boolean, marker: object|null }} s `restored` = the cache directory existed; `marker` = the parsed marker file or null
 * @returns {'ok'|'missing'|'invalid'|'unclean'|'unconfirmed'}
 *   missing = no cache (first run, evicted after 7 days idle); invalid = no / foreign marker; unclean = the last run did not finish saving (pre-save without post-save: the runner died, the save failed);
 *   unconfirmed = an earlier run already put the state to `unconfirmed` and nobody confirmed it since.
 */
export function judgeState({ restored, marker }) {
  if (!restored) return 'missing';
  if (!marker || marker.schemaVersion !== MARKER_VERSION || !['running', 'done'].includes(marker.phase) || !['ok', 'unconfirmed'].includes(marker.status)) return 'invalid';
  if (marker.phase !== 'done') return 'unclean';
  return marker.status === 'ok' ? 'ok' : 'unconfirmed';
}

const WHY = Object.freeze({
  missing: 'no saved state (first run or the cache was evicted)',
  invalid: 'the saved state has no valid marker',
  unclean: 'the previous run did not finish saving its state (a start may be missing from the ledger)',
  unconfirmed: 'the state was not confirmed after an earlier loss',
});

/**
 * The mode of THIS run. `configured` = `dispatch.actions.mode`; `confirm` = a person started the workflow by hand with `confirm_state` (only `workflow_dispatch`, decided by the caller);
 * `cleanStart` = this is the first run of the workflow ever (run number 1, first attempt), decided by the caller.
 * A state that is not `ok` runs as shadow, whatever is configured, unless it is confirmed; a confirmed state is `ok` from then on.
 * @returns {{ mode: 'shadow'|'live', status: 'ok'|'unconfirmed', judged: string, reason: string|null }}
 */
export function decideMode({ configured, judged, confirm = false, cleanStart = false }) {
  const wanted = configured === 'live' ? 'live' : 'shadow';
  if (judged === 'ok') return { mode: wanted, status: 'ok', judged, reason: null };
  if (confirm === true) return { mode: wanted, status: 'ok', judged, reason: `confirmed by a person (${WHY[judged] ?? judged})` };
  // T50d (#529): the very first run of the workflow has no state because nothing ever ran: there is no ledger to lose, so a "clean start" is trusted without a manual `confirm_state` step.
  // Only `missing` qualifies (an invalid / unclean / unconfirmed state means something DID run before); the caller decides `cleanStart` from the run number of the workflow.
  if (cleanStart === true && judged === 'missing') return { mode: wanted, status: 'ok', judged, reason: 'clean start (the first run of the workflow, nothing to lose)' };
  return { mode: 'shadow', status: 'unconfirmed', judged, reason: WHY[judged] ?? judged };
}

/** The marker written before the tick (`running`) and after it (`done`). */
export const markerOf = ({ phase, status, runId, now, startedAt }) => ({ schemaVersion: MARKER_VERSION, phase, status, runId: String(runId ?? ''), startedAt: startedAt ?? now.toISOString(), ...(phase === 'done' ? { savedAt: now.toISOString() } : {}) });
