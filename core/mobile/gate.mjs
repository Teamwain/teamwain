// core/mobile/gate.mjs: is this exact commit good enough to be released? (T95c2, #924). Pure over what GitHub returned, plus one reader. Whatever is not certainly green stops the release.
import { STATUS_PREFIX } from './approval.mjs';
import { sameApp } from './checks.mjs';
import { ACTIONS_APP } from './constants.mjs';

/** GitHub names a check of a called workflow `<job of the caller> / <job>`: the checks of the release itself never decide about the next one. */
export const OWN_CHECK_PREFIX = 'mobile_release / ';
const RED = ['failure', 'timed_out', 'startup_failure', 'cancelled', 'action_required'];
const MAX_PAGES = 10;

/** All check runs of a commit (the newest attempt of each); a list that cannot be read whole throws. */
export async function checkRunsAt(gh, sha) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const r = await gh.call('GET', `/commits/${sha}/check-runs?per_page=100&page=${page}`);
    if (!Array.isArray(r?.check_runs)) throw new Error('the list of checks is not readable');
    out.push(...r.check_runs);
    if (r.check_runs.length < 100) return out;
  }
  throw new Error('too many checks on the commit');
}

/** The newest run of every check (one app and one name). */
function newest(checks) {
  const last = new Map();
  for (const c of checks) { const key = `${c.app?.id}|${c.name}`; if (!last.has(key) || c.id > last.get(key).id) last.set(key, c); }
  return [...last.values()];
}

/**
 * The tests named in the settings must all be there, written by GitHub Actions, and EVERY run of them green; no other check or status may be red.
 * The build service is left out (a failed earlier attempt on the same commit must not forbid the next one), and so are the checks and statuses of the release and approvals.
 * @returns {{ ok: true } | { ok: false, reason: 'noTests'|'testsMissing'|'testsRunning'|'red', names?: string[] }}
 */
export function gateProblem({ checks, statuses, tests, serviceApp = {}, sha }) {
  if (!Array.isArray(tests) || tests.length === 0) return { ok: false, reason: 'noTests' };
  const here = (checks ?? []).filter((c) => c?.head_sha === sha);
  const runsOf = (name) => here.filter((c) => c.name === name && c.app?.slug === ACTIONS_APP.slug);
  const lost = tests.filter((name) => runsOf(name).length === 0 || runsOf(name).some((c) => c.status === 'completed' && !['success', ...RED].includes(c.conclusion)));
  if (lost.length) return { ok: false, reason: 'testsMissing', names: lost };
  const others = newest(here.filter((c) => !sameApp(c.app, serviceApp) && !String(c.name).startsWith(OWN_CHECK_PREFIX)));
  const red = [...tests.flatMap(runsOf), ...others].filter((c) => c.status === 'completed' && RED.includes(c.conclusion)).map((c) => c.name);
  const seen = new Set();
  const latest = (statuses ?? []).filter((s) => !seen.has(s?.context) && seen.add(s?.context)); // newest first
  red.push(...latest.filter((s) => ['failure', 'error'].includes(s?.state) && !String(s.context).startsWith(STATUS_PREFIX)).map((s) => s.context));
  if (red.length) return { ok: false, reason: 'red', names: [...new Set(red)] };
  const running = tests.filter((name) => runsOf(name).some((c) => c.status !== 'completed'));
  return running.length ? { ok: false, reason: 'testsRunning', names: running } : { ok: true };
}
