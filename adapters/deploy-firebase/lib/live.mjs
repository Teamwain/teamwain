// Ported from <upstream> scripts/deploy/lib/plan.mjs (compareLive, FIREBASE_RESERVED_ENV) @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Comparison of the registry with the LIVE configuration of v2 functions. A PURE function over live data as an INPUT - it reads no GCP, no disk,
// no network (reading the live state is T2e3c). It never returns env values or secret values, only names and version numbers.

/**
 * Keys that Firebase sets itself. Another env variable name on a live function = "ENV EXTRA" (prepare.js takes them over from the live function).
 * Source: runbook MK1-A (firebase-tools 15.4.0, lib/deploy/functions/prepare.js:210-221). `PM_CONFIG_SOURCE` of upstream is project-specific:
 * a project passes its own marker through `reservedEnv` of compareLive.
 */
export const FIREBASE_RESERVED_ENV = new Set(['FIREBASE_CONFIG', 'GCLOUD_PROJECT', 'EVENTARC_CLOUD_EVENT_SOURCE', 'FUNCTION_TARGET',
  'FUNCTION_SIGNATURE_TYPE', 'FUNCTION_REGION', 'LOG_EXECUTION_ID']);

/**
 * @param registry     the registry (`functions[]` with `name`, `secrets`)
 * @param live         `Map name -> detail` (`{ secrets: [{ key, version }], serviceAccount, buildServiceAccount, envKeys }`)
 * @param runtimeSa    content of `files.runtimeSa` (`computeSa`, `accounts`, `functions`)
 * @param buildAccount e-mail or name of the build account (`files.buildMigrated` `buildAccount`)
 * @param buildFns     Set of function names with the build account (`files.buildMigrated` `functions`)
 * @param projectId    project id for the e-mail of a service account given by name only (`adapterOptions.deploy-firebase.projectId`)
 * @param reservedEnv  extra env names of the project that are not a loss
 * @returns {{ lines: string[], unbind: Array<{ name: string, keys: string[] }>, pins: Array<{ key: string, fn: string, version: string }>, diffs: number }}
 */
export function compareLive({ registry, live, runtimeSa = {}, buildAccount = '', buildFns = new Set(), projectId = '', reservedEnv = [] }) {
  const reg = new Map((registry?.functions ?? []).map((f) => [f.name, f]));
  const reserved = new Set([...FIREBASE_RESERVED_ENV, ...reservedEnv]);
  const emailOf = (x) => {
    if (!x) return '';
    if (x === 'compute' || x === runtimeSa.computeSa) return runtimeSa.computeSa ?? '';
    if (x.includes('@')) return x;
    const acc = runtimeSa.accounts?.[x];
    return acc?.email ?? `${x}@${projectId}.iam.gserviceaccount.com`;
  };
  const buildEmail = emailOf(buildAccount);
  const lines = [];
  const unbind = [];
  const pins = [];
  for (const [name, d] of [...live].sort(([a], [b]) => a.localeCompare(b))) {
    const r = reg.get(name);
    if (!r) continue; // a function only in production: the plan reports it (LIVE-ONLY)
    const evKeys = r.secrets ?? [];
    const liveKeys = d.secrets.map((s) => s.key);
    for (const s of d.secrets) {
      pins.push({ key: s.key, fn: name, version: s.version });
      if (!evKeys.includes(s.key)) lines.push(`${name}: LIVE EXTRA: ${s.key} v${s.version}`);
    }
    for (const k of evKeys) if (!liveKeys.includes(k)) lines.push(`${name}: LIVE MISSING: ${k}`);
    // The registry binds no key but the live function does (even when a PR just removed the last key) -> unbind before the key is switched off.
    if (evKeys.length === 0 && liveKeys.length > 0) unbind.push({ name, keys: liveKeys });

    // Runtime account: live it must be `current` (not switched yet) or `target` (switched).
    const map = runtimeSa.functions?.[name];
    if (map) {
      const ok = [emailOf(map.current), emailOf(map.target)].filter(Boolean);
      if (d.serviceAccount && !ok.includes(d.serviceAccount)) lines.push(`${name}: LIVE SA ${d.serviceAccount} != ${ok.join(' / ')} (runtime SA file)`);
    } else if (d.serviceAccount) {
      lines.push(`${name}: SA ${d.serviceAccount} is not in the runtime SA file`);
    }

    // Build account: the build account for the functions of the migrated file, otherwise compute.
    const expectBuild = buildFns.has(name) ? buildEmail : emailOf('compute');
    if (expectBuild && d.buildServiceAccount && d.buildServiceAccount !== expectBuild) {
      lines.push(`${name}: LIVE BUILD ${d.buildServiceAccount} != ${expectBuild} (build-migrated file)`);
    }

    for (const k of d.envKeys) if (!reserved.has(k)) lines.push(`${name}: ENV EXTRA: ${k} (name only)`);
  }
  pins.sort((a, b) => a.key.localeCompare(b.key) || a.fn.localeCompare(b.fn));
  return { lines, unbind, pins, diffs: lines.length };
}
