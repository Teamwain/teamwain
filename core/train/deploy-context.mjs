// Ported from <upstream> scripts/release/lib/after.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — ONLY the part the deploy window needs:
// the `context` input of the deploy workflow (`validateContext`, origins, window names) and the waiting statuses of the deploy group.
// The rest of `after.mjs` (summary, hosting decision, conclusion) is T2c3b and extends this file / imports from it.
// Port fix: the upstream default `loadConfig()` (a local file) is gone — without `config` the `wHHMM` window names do not validate (fail closed).
import { isDeployWName } from '#core/train/window.mjs';

/** Origin of a deploy workflow dispatch. `manual` = a manual run. */
export const ORIGINS = ['manual', 'window', 'hotfix'];
/** Origins for which `after` decides about hosting (T2c3b). */
export const HOSTING_ORIGINS = ['window'];

export const CONTEXT_MAX_LENGTH = 8000;
const CONTROL = /[\u0000-\u001f\u007f]/;
const RUN_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/;

/** Values of `window` from the guard: noon | evening | morning | manual, plus `wHHMM` only for a window of `windows.deploy` (#1325, isDeployWName). */
export const WINDOWS = ['noon', 'evening', 'morning', 'manual'];

/** Allowed fields of the context and their checks (return an error text or null). */
const CONTEXT_FIELDS = {
  window: (v, cfg) => (WINDOWS.includes(v) || isDeployWName(v, cfg()) ? null : 'window musí být noon, evening, morning, manual nebo wHHMM okna z windows.deploy'),
  source: (v) => (['manual', 'timer', 'schedule'].includes(v) ? null : 'source musí být manual, timer nebo schedule'),
  reason: (v) => (typeof v === 'string' && v.trim().length >= 3 && v.length <= 300 && !CONTROL.test(v) ? null : 'reason: text 3–300 znaků bez řídicích znaků'),
  runUrl: (v) => (typeof v === 'string' && RUN_URL.test(v) ? null : 'runUrl musí být odkaz na běh GitHub Actions (https://github.com/<owner>/<repo>/actions/runs/<id>)'),
  // #355: rollback and the drill ride in `context`, not as workflow inputs; the rollback-gate job decides together with the repository variable.
  rollback: (v) => (typeof v === 'boolean' ? null : 'rollback musí být true / false'),
  rollbackDrill: (v) => (typeof v === 'boolean' ? null : 'rollbackDrill musí být true / false'),
  manualOnly: (v) => (Array.isArray(v) && v.length <= 60 && v.every((m) => typeof m === 'string' && m.length >= 1 && m.length <= 200 && !CONTROL.test(m))
    ? null : 'manualOnly: pole nejvýš 60 textů po 1–200 znacích bez řídicích znaků'),
};

/**
 * Validation of the `context` input (schema: only allowed fields, bounded lengths, an unknown field = error).
 * @param raw     string from the workflow input (empty = `{}`)
 * @param origin  manual | window | hotfix — hotfix requires `reason`; `config` = release-train data (missing = `wHHMM` is not valid)
 * @returns {{ ok: boolean, value: object, errors: string[] }}
 */
export function validateContext(raw, { origin = 'manual', config = null } = {}) {
  const text = raw == null || String(raw).trim() === '' ? '{}' : String(raw);
  if (text.length > CONTEXT_MAX_LENGTH) return { ok: false, value: {}, errors: [`context je delší než ${CONTEXT_MAX_LENGTH} znaků`] };
  let value;
  try { value = JSON.parse(text); } catch { return { ok: false, value: {}, errors: ['context není platný JSON'] }; }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { ok: false, value: {}, errors: ['context musí být JSON objekt'] };
  const errors = [];
  for (const [k, v] of Object.entries(value)) {
    const check = Object.hasOwn(CONTEXT_FIELDS, k) ? CONTEXT_FIELDS[k] : null;
    if (!check) { errors.push(`neznámé pole ${JSON.stringify(k.slice(0, 40))}`); continue; }
    const e = check(v, () => config);
    if (e) errors.push(e);
  }
  if (origin === 'hotfix' && value.reason == null) errors.push('hotfix vyžaduje reason');
  return { ok: errors.length === 0, value: errors.length ? {} : value, errors };
}

/** Run statuses that WAIT in a concurrency group (not running). GitHub keeps at most one waiting run per group. */
export const WAITING_STATUSES = ['queued', 'pending', 'waiting', 'requested'];
