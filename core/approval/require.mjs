// Ported from <upstream> scripts/ops/lib/require-approval.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Generalised: the decision comes from the configured approve adapter (request + verify), not from a PM-specific approval script.
//
// A script with a live mode (`--apply`, `--remove`, a real merge) calls `requireApproval(step, target, { adapters })` BEFORE the first change.
// Fail closed: an adapter error, a missing verdict or anything but `ok === true` with code 0 means denied. Dry-run does not call it.

import { loadProjectFile, projectRoot } from '#core/config/index.mjs';

// Review of PR #34: like upstream `approval.mjs require`, the level comes from the project's approval tiers (files.approvalTiers):
// A = reversible and watched → approved without asking; C = owner only → never automated; anything else = B → the approve adapter
// decides (it knows the B allow-list and refuses unknown steps). Unreadable tiers file = denied (fail closed).
export const EXIT_FILIP_ONLY = 3;
export const TIER_FILE_KEYS = Object.freeze(['schemaVersion', '_comment', 'A', 'B', 'C']);
const STEP_NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * Level of `step` from the tiers file: 'A' | 'B' | 'C'. Like upstream `loadTiers`/`runRequire`: the step is lower-cased, a step in two
 * sections is an error (the weaker level would win), sections must be plain objects, own keys only (no prototype names).
 * Optional section B = the project's B allow-list: when present, a step in no section is unknown → error (fail closed, as upstream);
 * without B the step is B and the approve adapter decides (it must refuse steps outside its allow-list).
 */
export function levelOf(step, tiers) {
  if (!tiers || typeof tiers !== 'object' || Array.isArray(tiers)) throw new Error('approval tiers must be an object');
  // Review of PR #34: a typo (`"c"`, `"Cena"`) must not silently weaken a step to B - only known sections, only lower-case step names.
  for (const k of Object.keys(tiers)) if (!TIER_FILE_KEYS.includes(k)) throw new Error(`approval tiers: unknown section "${k}"`);
  const s = String(step ?? '').toLowerCase();
  if (!s) throw new Error('empty step');
  const found = [];
  for (const lvl of ['A', 'B', 'C']) {
    const sec = tiers[lvl];
    if (sec === undefined) continue;
    if (!sec || typeof sec !== 'object' || Array.isArray(sec)) throw new Error(`approval tiers: section ${lvl} must be an object`);
    for (const k of Object.keys(sec)) if (!STEP_NAME_RE.test(k)) throw new Error(`approval tiers: step "${k}" in ${lvl} is not a lower-case step name`);
    if (Object.hasOwn(sec, s)) found.push(lvl);
  }
  if (found.length > 1) throw new Error(`step "${s}" has two levels (${found.join(' and ')})`);
  if (found.length === 1) return found[0];
  if (tiers.B !== undefined) throw new Error(`unknown step "${s}" - not in approval tiers A, B or C`);
  return 'B';
}

/** Today's date (YYYY-MM-DD) in the project time zone - target of steps with a `date` target (`/schvaluji iam-apply 2026-10-14`). */
export function todayIn(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const firstLine = (e) => String(e?.message ?? e ?? '').split('\n')[0].slice(0, 200);

/**
 * @param {string} step    step name (key in the project's approval tiers; not A/C = B)
 * @param {string|number} target
 * @param {{adapters: {approve: object}, root?: string, tiers?: object, usedBy?: string, sha?: string}} opts
 * @returns {Promise<{ok: boolean, code: number, message: string}>} never throws
 */
export async function requireApproval(step, target, { adapters, root = projectRoot(), tiers, usedBy = '', sha = '' } = {}) {
  const subject = `${String(step ?? '').toLowerCase()} ${target}`;
  const approve = adapters?.approve;
  let level;
  try { level = levelOf(step, tiers ?? loadProjectFile('approvalTiers', root)); } catch (e) {
    return { ok: false, code: 1, message: `denied: ${firstLine(e)} - nothing done` };
  }
  if (level === 'A') return { ok: true, code: 0, message: `A ${subject}: no approval needed (reversible and watched)` };
  if (level === 'C') return { ok: false, code: EXIT_FILIP_ONLY, message: `C ${subject}: owner only, outside the system - automation never does this step` };
  const deny = (code, detail = '') => {
    let message;
    try { message = approve.denialMessage(code, level, subject, detail); } catch { message = ''; }
    return { ok: false, code, message: typeof message === 'string' && message ? message : `denied (code ${code}) level ${level} "${subject}"${detail ? `: ${detail}` : ''} - nothing done` };
  };
  if (!approve || typeof approve.verify !== 'function' || typeof approve.request !== 'function') return deny(1, 'no approve adapter');
  const ctx = { level, subject, sha, usedBy };
  let verdict;
  try {
    verdict = await approve.verify(ctx);
  } catch (e) {
    return deny(1, firstLine(e));
  }
  if (verdict?.ok === true && verdict.code === 0) return { ok: true, code: 0, message: String(verdict.message ?? '') };
  // Not approved: ask once through the channel so the human can answer; a failure to ask changes nothing about the denial.
  try { await approve.request(ctx); } catch { /* denial stands */ }
  const code = typeof verdict?.code === 'number' && verdict.code !== 0 ? verdict.code : 1;
  return deny(code, verdict ? '' : 'unclear verdict');
}
