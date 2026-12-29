// T69h (#650): watch of the monthly GitHub Actions minutes quota — pure logic (no network, no fs, no clock; `now` is an argument).
// Data source (step 1 of the issue): variant B = own measurement from the repo's runs (core/train/actions-minutes.mjs, window = start of the month).
// docs.github.com was unreachable from the session, so the billing API (`/users|organizations/{x}/settings/billing/usage`) could NOT be verified;
// it needs a PAT/App permission (`Plan` / `Administration`) that `github.token` lacks → criterion A(a) fails → B. Only THIS repo is counted (not the whole account).
// Quotas are per plan (included minutes/month): Free 2000, Pro/Team 3000, Enterprise 50000 (public repos: unlimited → watch does nothing). Unify with core/runners/cost-guard.mjs (#630) once merged.
// Plan: no `plan` key in the config = default Pro 3000 (as before); an unrecognised `plan` value = unknown quota (NaN) → no brake, one "unknown plan" line; `actionsQuotaMin` overrides.
// Levels: ok < WARN_PCT <= warn < BRAKE_PCT <= brake. An incomplete estimate is a LOWER BOUND (cut-off runs only add usage): a lower bound >= BRAKE_PCT may pull the brake, below it only warns.
// Switch `cfg.minutesWatch`: 'off' = watch does nothing (one summary line); 'warn' (also when missing: projects that update keep working, CLAUDE.md rule 6) = notifications only, never the brake; 'brake' = opt-in full behaviour; any other value = 'warn'.
// The brake issue carries MINUTES_BRAKE_MARKER; only a closed issue with the marker counts as "closed this month" (a closed manual/server brake-train STOP does not block the watch).
// The watch never switches `runners.*`, it only recommends.
// Releasing the brake: close the issue labelled `labels.platformBrake` (or admin `resume`). A brake issue closed in the current month (UTC) is never re-opened that month.
export const WARN_PCT = 80;
export const BRAKE_PCT = 95;
export const PLAN_QUOTAS = { free: 2000, pro: 3000, team: 3000, enterprise: 50000 };
export const DEFAULT_PLAN = 'pro';
export const MINUTES_BRAKE_MARKER = '<!-- teamwain:minutes-brake -->';
export const WATCH_MODES = ['off', 'warn', 'brake'];
const RANK = { none: 0, ok: 0, unknown: 0, warn: 1, brake: 2 };

/** Watch mode from `cfg.minutesWatch`: missing = 'warn' (the brake is opt-in); unknown value = 'warn' (never the brake). */
export function watchMode(cfg) {
  const v = cfg?.minutesWatch;
  if (v == null || v === '') return 'warn';
  const m = String(v).toLowerCase();
  return WATCH_MODES.includes(m) ? m : 'warn';
}

/** Included minutes for the configured plan (`cfg.plan`); public repo = Infinity; no plan key = default; unrecognised plan = NaN. */
export function quotaFor(cfg, { isPublic = false } = {}) {
  if (isPublic) return Infinity;
  const n = Number(cfg?.actionsQuotaMin);
  if (Number.isFinite(n) && n > 0) return n;
  if (cfg?.plan == null || cfg.plan === '') return PLAN_QUOTAS[DEFAULT_PLAN];
  return PLAN_QUOTAS[String(cfg.plan).toLowerCase()] ?? NaN;
}

/** Level from used / included minutes. Anything not a finite positive number (or infinite quota) = 'unknown', never 'brake'. */
export function minutesLevel({ used, included }) {
  if (!Number.isFinite(used) || !Number.isFinite(included) || used <= 0 || included <= 0) return 'unknown';
  const pct = (used / included) * 100;
  if (pct >= BRAKE_PCT) return 'brake';
  if (pct >= WARN_PCT) return 'warn';
  return 'ok';
}

/** What to do: notify only when the level rises above the already notified one (`notified`); pull the brake when no brake is open and none was closed this month (an incomplete estimate is a lower bound, so it may brake). */
export function watchDecision({ level, brakeOpen = false, brakeClosedThisMonth = false, notified = 'none' }) {
  const rank = RANK[level] ?? 0;
  const notify = rank > (RANK[notified] ?? 0) ? level : 'none';
  return { notify, pullBrake: level === 'brake' && !brakeOpen && !brakeClosedThisMonth };
}

/** Month key (UTC) — the notified level resets when it changes. */
export const periodOf = (now) => now.toISOString().slice(0, 7);

/** Summary row for the night summary (always). */
export function watchLine({ used, included, level, incomplete }) {
  const pct = Number.isFinite(included) && included > 0 ? ((used / included) * 100).toFixed(0) : '?';
  return `minuty: ${used} / ${Number.isFinite(included) ? included : '∞'} (${pct} %) · úroveň ${level}${incomplete ? ' · odhad (neúplný)' : ''}`;
}

/** One message (TG-1: verdict on top, one action per line). '' = nothing to say. */
export function watchText({ level, used, included, now, allSelfHosted = false, incomplete = false, braked = false }) {
  if (level !== 'warn' && level !== 'brake') return '';
  const pct = Math.round((used / included) * 100);
  const atLeast = incomplete ? 'aspoň ' : '';
  const hint = incomplete ? ' (odhad neúplný — dolní mez)' : '';
  const day = now.getUTCDate();
  const tempo = Math.round(used / Math.max(1, day));
  const lines = [];
  if (level === 'warn') {
    lines.push(`🟡 GitHub Actions: spotřebováno ${atLeast}${pct} % minut plánu (${atLeast}${used} / ${included})${hint} → zbývá ~${Math.max(0, included - used)} min, tempo ~${tempo} min/den`);
  } else {
    lines.push(`🔴 GitHub Actions: spotřebováno ${atLeast}${pct} % minut plánu (${atLeast}${used} / ${included})${hint}${braked ? ' → brzda vlaku zatažena' : ''}`);
  }
  if (!allSelfHosted) lines.push('→ přepněte `runners.*` na server: docs/servery.md');
  if (braked) lines.push('→ brzdu uvolníte zavřením issue se štítkem brzdy');
  return lines.join('\n');
}
