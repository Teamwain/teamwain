// Ported from <upstream> scripts/deploy/lib/plan.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Deploy plan from fingerprints - a PURE function, no disk and no network. The shell commands in the steps are strings only;
// nothing is executed here (execution is the job of the deploy steps, T2e2).
//
// Statuses: NEW (in code, not in the stored fingerprints), MOVED (stored under ANOTHER codebase), CHANGED (fingerprint differs),
// SAME, BASELINE-ONLY (stored, no longer in code), LIVE-ONLY (in production, not in code; only with live data).
// Batch rules: named form `functions:<codebase>:<fn>`; normal functions in batches <= batchSize; every critical function ALONE
// with a note; a change in a frozen function is an error unless explicitly allowed; deletion is NEVER proposed as a command.
import { FINGERPRINT_FORMAT } from './fingerprint.mjs';

export const STATUS = {
  new: 'NEW',
  moved: 'MOVED',
  changed: 'CHANGED',
  same: 'SAME',
  baselineOnly: 'BASELINE-ONLY',
  liveOnly: 'LIVE-ONLY',
};

/** Defaults for the deploy command (overridable by options.batchSize / options.discoveryTimeout). */
export const BATCH_SIZE = 10;
export const DISCOVERY_TIMEOUT = 300;

/** PowerShell command; the `--only` value is quoted (PowerShell would split on commas). */
export function deployCommand(codebase, names, { projectId, discoveryTimeout = DISCOVERY_TIMEOUT } = {}) {
  const only = names.map((n) => `functions:${codebase}:${n}`).join(',');
  return `$env:FUNCTIONS_DISCOVERY_TIMEOUT=${discoveryTimeout}; firebase deploy --project ${projectId} --only "${only}"`;
}

/**
 * @param current          `{ name: hash }` - fingerprints of the code now
 * @param baseline         `{ name: hash }` - stored after the last deploy
 * @param registry         function registry (class, codebase)
 * @param live             `Set` of names in production, or null
 * @param allowFrozen      reason for allowing a change in a frozen function (string) or null
 * @param currentCodebase  `{ name: codebase }` - where the code exports the function now
 * @param baselineCodebase `{ name: codebase }` - the codebase it is stored under
 * @param options          `{ projectId, batchSize, discoveryTimeout }`
 */
export function planDeploy({ current, baseline, registry, live = null, allowFrozen = null, codebase = 'default',
  currentCodebase = {}, baselineCodebase = {}, options = {} }) {
  const batchSize = options.batchSize ?? BATCH_SIZE;
  const cmd = (cb, names) => deployCommand(cb, names, options);
  const reg = new Map((registry?.functions ?? []).map((f) => [f.name, f]));
  const rows = [];
  for (const name of Object.keys(current).sort()) {
    const cb = currentCodebase[name] ?? reg.get(name)?.codebase ?? codebase;
    const was = baselineCodebase[name] ?? codebase;
    const status = !(name in baseline) ? STATUS.new
      : was !== cb ? STATUS.moved
        : baseline[name] === current[name] ? STATUS.same : STATUS.changed;
    rows.push({ name, status, class: reg.get(name)?.class ?? 'normal', codebase: cb, ...(status === STATUS.moved ? { from: was } : {}) });
  }
  for (const name of Object.keys(baseline).sort()) {
    if (!(name in current)) rows.push({ name, status: STATUS.baselineOnly, class: reg.get(name)?.class ?? '?' });
  }
  if (live) {
    for (const name of [...live].sort()) {
      if (!(name in current)) rows.push({ name, status: STATUS.liveOnly, class: '?' });
    }
  }

  const toDeploy = rows.filter((r) => r.status === STATUS.new || r.status === STATUS.changed || r.status === STATUS.moved);
  const frozenChanged = toDeploy.filter((r) => r.class === 'frozen');
  const errors = [];
  if (frozenChanged.length && !allowFrozen) {
    errors.push(`change in a frozen function (${frozenChanged.length}): ${frozenChanged.map((r) => r.name).join(', ')} - deploy refused. Conscious override: --allow-frozen "<reason>"`);
  }

  const steps = [];
  const byCodebase = new Map();
  for (const r of toDeploy) {
    if (!byCodebase.has(r.codebase)) byCodebase.set(r.codebase, []);
    byCodebase.get(r.codebase).push(r);
  }
  for (const [cb, list] of [...byCodebase].sort()) {
    // Moves go separately and FIRST in a codebase: the CLI must adopt the function without offering a deletion.
    const moves = list.filter((x) => x.status === STATUS.moved && x.class !== 'critical').map((x) => x.name);
    for (let i = 0; i < moves.length; i += batchSize) {
      const names = moves.slice(i, i + batchSize);
      steps.push({ kind: 'move', codebase: cb, names, command: cmd(cb, names),
        note: `MOVE to codebase '${cb}' (${names.length}) - the CLI must adopt the functions WITHOUT asking to delete; a delete prompt -> N and STOP` });
    }
    for (const r of list.filter((x) => x.class === 'critical')) {
      steps.push({ kind: 'critical', codebase: cb, names: [r.name], command: cmd(cb, [r.name]),
        note: `CRITICAL ${r.name} - alone; verify after the deploy (smoke --only ${r.name}) and only then continue` });
    }
    const rest = list.filter((x) => x.class !== 'critical' && x.status !== STATUS.moved).map((x) => x.name);
    for (let i = 0; i < rest.length; i += batchSize) {
      const names = rest.slice(i, i + batchSize);
      steps.push({ kind: 'batch', codebase: cb, names, command: cmd(cb, names) });
    }
  }

  const summary = {};
  for (const r of rows) summary[r.status] = (summary[r.status] ?? 0) + 1;
  return { rows, steps, errors, summary, exitCode: errors.length ? 1 : 0 };
}

/**
 * Stored fingerprints of a different format than the tools compute. A different format is not comparable: the plan would report
 * "everything CHANGED" and look like a real wave. Format 1 has no `format` field.
 * @param baselines `[{ file, data }]`
 */
export function staleFormat(baselines, format = FINGERPRINT_FORMAT) {
  return baselines.filter(({ data }) => (data.format ?? 1) !== format);
}
