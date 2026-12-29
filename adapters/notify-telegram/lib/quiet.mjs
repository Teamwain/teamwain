// Ported from <upstream> scripts/release/lib/notify.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - `isQuiet`, `inNightQuiet`, `droppedQuiet`.
// Differences: `quietHours` / time zone come from the caller (release-train data), not from loadConfig(); the quiet mode is an option (default = upstream 'always').
import { DEFAULT_TIME_ZONE, pragueNow } from '#core/train/window.mjs';
import { DEFAULT_QUIET_MODE } from './constants.mjs';

const DRY_FIRST = /^\[DRY-RUN/;

/**
 * Quiet message = the first line (after an optional `[DRY-RUN…]`) is ✅ and no line starts with 🟡 / 🔴 (nothing is asked of the human).
 * POUCENI(#590): the verdict is read from the text, not from the caller - a new ✅ message without an action is quiet by itself, 🟡/🔴 always ring.
 */
export function isQuiet(text) {
  const lines = String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  const body = lines[0] && DRY_FIRST.test(lines[0]) ? lines.slice(1) : lines;
  return Boolean(body[0]?.startsWith('✅')) && !body.some((l) => /^(🟡|🔴)/u.test(l));
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const hhmmToMin = (s) => { const m = HHMM.exec(String(s ?? '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

/**
 * VLAK-NOC-1 (#1151): is `now` inside the night quiet for the workflow in `GITHUB_WORKFLOW_REF`? `quietHours` = { from, to, workflows } (release-train data);
 * from ≥ to = across midnight. A missing / invalid section, an empty list or a workflow outside the list = false (fail safe = messages go out).
 */
export function inNightQuiet(now, env, release) {
  const q = release?.quietHours;
  const timezone = release?.timezone ?? DEFAULT_TIME_ZONE;
  const from = hhmmToMin(q?.from), to = hhmmToMin(q?.to);
  if (from === null || to === null || from === to || !Array.isArray(q?.workflows) || !q.workflows.length) return false;
  const wf = /\/\.github\/workflows\/([^/@]+)@/.exec(String(env?.GITHUB_WORKFLOW_REF ?? ''))?.[1];
  if (!wf || !q.workflows.includes(wf)) return false;
  const m = pragueNow(now, timezone).minutes;
  return from < to ? m >= from && m < to : m >= from || m < to;
}

/**
 * A message that is not sent at all: ✅ without an action, no button, and the caller does not insist on a loud one (`silent !== false`).
 * Mode 'always' applies to every workflow all day, but only in CI (GITHUB_ACTIONS === 'true'); 'night' = quietHours only; 'never' = never dropped.
 * POUCENI(#1151): the quiet only removes summaries without an action - 🔴 / 🟡 and buttons always go out.
 * @returns {string|null} reason, or null = send it
 */
export function droppedQuiet(text, { replyMarkup = null, silent, digest = false, now = new Date(), env = process.env, release = {}, mode = DEFAULT_QUIET_MODE } = {}) {
  if (mode === 'never' || digest || replyMarkup || silent === false || !isQuiet(text)) return null;
  if (mode === 'always' && env?.GITHUB_ACTIONS === 'true') return 'no action (quiet mode)';
  return inNightQuiet(now, env, release) ? 'night quiet' : null;
}
