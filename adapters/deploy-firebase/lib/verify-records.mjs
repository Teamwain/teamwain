// Ported from <upstream> scripts/deploy/lib/verify-records.mjs @ 52b4414123cebb8f1615b1d5020ae99dfb4d0db7 (UPSTREAM.md)
// Check of the fingerprints after a deploy (RELEASE-ROLLBACK-1, from #308): "the fingerprints agree with the plan". A PURE function, no disk, no network.
//
// A fingerprint (`<files.fingerprintsDir>/<codebase>.json`) is a claim "this runs in production". When it lies, the next plan either does
// not deploy a change (the fingerprint says it is already out) or deploys again what is out. So before a PR with fingerprints is merged
// (and ALWAYS before an automatic merge) it is verified that `record` wrote exactly what was deployed:
//   - only a function the plan marked NEW/MOVED/CHANGED in this codebase (and that is in the list of really deployed ones, when known)
//     may change or appear;
//   - only a function the plan reports as BASELINE-ONLY (deleted from the code) or MOVED away from the codebase may disappear;
//   - `codebase` in the file = the file name, `format` does not change, `commit` = the deployed commit (when known);
//   - mode `current` (CI over a PR): the hash of a changed function = the fingerprint computed from the code in the PR.

import { STATUS } from './plan.mjs';

const DEPLOYABLE = new Set([STATUS.new, STATUS.moved, STATUS.changed]);

/** Difference of two maps `name -> hash`. */
export function diffFunctions(prev = {}, next = {}) {
  const changed = [];
  const added = [];
  const removed = [];
  for (const [n, h] of Object.entries(next)) {
    if (!(n in prev)) added.push(n);
    else if (prev[n] !== h) changed.push(n);
  }
  for (const n of Object.keys(prev)) if (!(n in next)) removed.push(n);
  return { changed: changed.sort(), added: added.sort(), removed: removed.sort() };
}

/**
 * @param files    `[{ codebase, prev, next }]` - `prev` = the fingerprint in base (may be null), `next` = the new fingerprint
 * @param commit   the deployed commit (or null = not checked)
 * @param plan     output of the plan of the same run (or null)
 * @param deployed `Set` of the really deployed functions (or null)
 * @param current  `{ name: hash }` computed from the code (or null)
 * @param dir      `files.fingerprintsDir`, only for the texts of the messages
 * @returns `{ errors, warnings, touched }` - `touched` = names with a changed / added fingerprint.
 *   errors = a proven mismatch (the PR must not be merged); warnings = a doubt this check cannot decide (blocks nothing).
 */
export function verifyRecords({ files, commit = null, plan = null, deployed = null, current = null, dir = 'fingerprints' }) {
  const errors = [];
  const warnings = [];
  const touched = [];
  if (!files.length) warnings.push('no fingerprint file to check');
  // An empty list of deployed functions (the output of the deploy job is missing / a window without a selection) is no proof that nothing was deployed -> not checked.
  if (deployed && deployed.size === 0) { warnings.push('the list of deployed functions is empty - the "really deployed" check is skipped'); deployed = null; }
  // LESSON(#964): the plan gives a function deleted from the code but still running TWO rows (BASELINE-ONLY + LIVE-ONLY);
  // a `name -> row` map let the later LIVE-ONLY win and the removal from the fingerprint failed. So `name -> [rows]` and ANY row decides.
  const rows = new Map();
  for (const r of plan?.rows ?? []) {
    if (!rows.has(r.name)) rows.set(r.name, []);
    rows.get(r.name).push(r);
  }
  for (const { codebase, prev, next } of files) {
    const where = `${dir}/${codebase}.json`;
    if (!next || typeof next.functions !== 'object') { errors.push(`${where}: the functions field is missing`); continue; }
    if ((next.codebase ?? 'default') !== codebase) errors.push(`${where}: field codebase '${next.codebase}' != file name`);
    if (prev && (prev.format ?? 1) !== (next.format ?? 1)) {
      // A write after a deploy must not change the format. A rebaseline (a PR from a human, `--compute`) may - but only when every hash
      // agrees with the computation from the PR code (below) and the set of functions stayed the same (POUCENI(#674): a rebaseline adds nothing and removes nothing).
      if (!current) errors.push(`${where}: the fingerprint format changed (${prev.format ?? 1} -> ${next.format ?? 1}) - that is a rebaseline, not a write after a deploy`);
      else {
        const dk = diffFunctions(prev.functions ?? {}, next.functions);
        for (const n of dk.added) errors.push(`${where}: a rebaseline (format ${prev.format ?? 1} -> ${next.format ?? 1}) must not add function ${n}`);
        for (const n of dk.removed) errors.push(`${where}: a rebaseline (format ${prev.format ?? 1} -> ${next.format ?? 1}) must not remove function ${n}`);
      }
    }
    if (commit && next.commit !== commit) errors.push(`${where}: commit ${String(next.commit).slice(0, 12)} != deployed ${commit.slice(0, 12)}`);

    const d = diffFunctions(prev?.functions ?? {}, next.functions);
    for (const n of [...d.changed, ...d.added]) {
      touched.push(n);
      if (plan) {
        const list = rows.get(n) ?? [];
        const r = list.find((x) => DEPLOYABLE.has(x.status)) ?? list[0];
        if (!r || !DEPLOYABLE.has(r.status)) errors.push(`${where}: ${n} has a new fingerprint, but the plan did not deploy it (${r?.status ?? 'not in the plan'})`);
        else if (r.codebase !== codebase) errors.push(`${where}: according to the plan ${n} belongs to codebase '${r.codebase}'`);
      }
      if (deployed && !deployed.has(n)) errors.push(`${where}: ${n} has a new fingerprint, but it was not deployed in this run`);
      if (current && current[n] !== next.functions[n]) errors.push(`${where}: ${n} - fingerprint ${next.functions[n]} != computed from the code ${current[n] ?? '(the function is not in the code)'}`);
    }
    for (const n of d.removed) {
      if (!plan) continue;
      const list = rows.get(n) ?? [];
      const ok = list.some((r) => r.status === STATUS.baselineOnly || (r.status === STATUS.moved && r.from === codebase));
      if (!ok) errors.push(`${where}: ${n} disappeared from the fingerprints, but the plan reports it neither as deleted nor as moved (${list.map((r) => r.status).join(' + ') || 'not in the plan'})`);
    }
  }
  return { errors, warnings, touched: touched.sort() };
}
