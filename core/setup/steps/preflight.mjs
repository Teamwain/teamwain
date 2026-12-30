// core/setup/steps/preflight.mjs — checks before the first write (T6b, issue #182): `gh` login, and the minutes warning for `run: actions` in a PRIVATE repository.
// The estimate is the one of docs/servery.md (15 min x 1-2 min per run = 2 900-5 800 min / month; Free 2 000, Pro/Team 3 000; public repository and self-hosted runner 0): constants here, one source.
import { ACTIONS_DEFAULTS } from '#core/dispatch/actions-config.mjs';
import { FREE_MINUTES } from '#core/runners/cost-guard.mjs';
import { ghApi } from './exec.mjs';
import { LEGACY_LANGUAGE, t } from '#core/i18n/index.mjs';

export const MINUTES_PER_RUN = Object.freeze({ min: 1, max: 2 });
export { FREE_MINUTES };
const MONTH_MINUTES = 30 * 24 * 60;

/** Runs per month for a `*\/N` cron minute step (the default 15 -> 2 880); other shapes -> null (no estimate, the warning stays general). */
export function runsPerMonth(cron) {
  const m = /^\*\/(\d+)\s/.exec(String(cron ?? '').trim());
  return m && Number(m[1]) >= 5 ? Math.round(MONTH_MINUTES / Number(m[1])) : null;
}

/** @returns {string[]} warning lines in `lang` (empty when the repository is public: the caller decides) */
export function privateActionsWarning(cron = ACTIONS_DEFAULTS.cron, lang = LEGACY_LANGUAGE) {
  const runs = runsPerMonth(cron);
  const T = (k, v) => t(`setup.preflight.${k}`, v, lang);
  const free = Object.entries(FREE_MINUTES).map(([k, v]) => `${k} ${v}`).join(', ');
  const est = runs ? T('estimate', { cron, runs, min: MINUTES_PER_RUN.min, max: MINUTES_PER_RUN.max, lo: runs * MINUTES_PER_RUN.min, hi: runs * MINUTES_PER_RUN.max, free }) : T('estimateUnknown', { cron });
  return [T('warning', { estimate: est }), T('recommend')];
}

/** `true` / `false`, or `null` when it cannot be read (then no warning is given and nothing is claimed). */
export function repoIsPrivate(exec, repo) {
  try { const r = ghApi(exec, 'GET', `/repos/${repo}`); return typeof r?.private === 'boolean' ? r.private : null; } catch { return null; }
}
