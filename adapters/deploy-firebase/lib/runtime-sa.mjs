// Ported from <upstream> scripts/deploy/lib/runtime-sa.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Runtime service-account map (files.runtimeSa): load and PURE validation (no disk, no network).
// The map lives outside the fingerprint inputs, so changing it redeploys nothing; the check below keeps map and code in agreement.
//
// Fields:
//   computeSa   the project's default compute SA (has roles/editor; the deployer must NOT have actAs on it)
//   accounts    key = account name (<accountPrefix>...), email, status (exists | planned | pending), deployerActAs (the deployer has actAs,
//               so the server may deploy functions under it), needs (capabilities its functions may need), codeConst (where the code
//               constant lives), wideRights (may hold wide rights - the one reserved account; its functions are always flags: ["wide"])
//   waves       id -> { order, state: planned | in-progress | done, kind, critical?, manual? }
//   functions   name -> { current, target, wave, flags?, capsIgnored?, capsIgnoredReason? }
//               current = what it runs under TODAY ('compute' or an account key); target = where it is heading ('tbd' only for frozen)
import { serviceAccountDomain } from './options.mjs';

export const COMPUTE = 'compute';
const STATES = ['planned', 'in-progress', 'done'];
/** Capabilities with a wide reach: only accounts with `wideRights: true` and functions with `flags: ["wide"]` may have them. */
export const WIDE_CAPS = ['authAdmin', 'secretManagerApi', 'remoteConfig'];
/** `pending`: the code with the account constant is ready, but a human has not created the account yet (nothing deploys under it). */
const ACCOUNT_STATUS = ['exists', 'planned', 'pending'];
/** Capability on ANOTHER project's remote config: only for an account that is not auto-deployed and has its own `iamScript`. */
export const APP_RC_CAPS = ['appRemoteConfig'];

/** Files with the account constant (`codeConst`): an object `{ file, name }` or an array of them (one per codebase). */
export function codeConstsOf(account) {
  const c = account?.codeConst;
  return !c ? [] : Array.isArray(c) ? c : [c];
}

/** E-mails of accounts the deployer has actAs on - only functions under them may be deployed by the server. */
export function autoDeployAccounts(map) {
  return Object.values(map?.accounts ?? {}).filter((a) => a.deployerActAs === true && a.status === 'exists').map((a) => a.email).sort();
}

const asSet = (a) => new Set(a ?? []);

/**
 * Validate the map. Returns `[{ fn, msg }]`; empty = fine.
 *
 * @param map        content of the runtime-sa file
 * @param registry   function registry (`{ functions: [...] }`)
 * @param projectId  project id (the account e-mail domain)
 * @param accountPrefix  prefix of account keys (options.accountPrefix)
 * @param inventory  `{ fn: { caps, markers } }` capabilities and imported account-constant files per function (null = no code check)
 * @param constText  `{ file: text | null }` contents of the constant files (null = skip)
 * @param endpoints  `{ fn: declaration }` from the build (deep mode; null = skip)
 */
export function checkRuntimeSa({ map, registry, projectId, accountPrefix = 'fn-', inventory = null, constText = null, endpoints = null }) {
  const errors = [];
  const err = (fn, msg) => errors.push({ fn, msg });
  const accounts = map?.accounts ?? {};
  const waves = map?.waves ?? {};
  const fns = map?.functions ?? {};
  if (!map || typeof map.functions !== 'object' || typeof map.accounts !== 'object' || typeof map.waves !== 'object') {
    return [{ fn: '(map)', msg: 'accounts / waves / functions are missing' }];
  }
  const domain = serviceAccountDomain(projectId);
  const compute = map.computeSa ?? '';
  if (!compute.endsWith('-compute@developer.gserviceaccount.com')) err('(map)', `computeSa '${compute}' is not the default compute SA`);

  // ─── accounts ───
  const emails = new Set();
  for (const [key, a] of Object.entries(accounts)) {
    if (!key.startsWith(accountPrefix)) err(key, `account key must start with '${accountPrefix}'`);
    if (a.email !== `${key}${domain}`) err(key, `email '${a.email}' != '${key}${domain}'`);
    if (a.email === compute || /appspot\.gserviceaccount\.com$/.test(a.email ?? '')) err(key, 'the compute or appspot account must not be a group runtime account (it has Editor)');
    if (emails.has(a.email)) err(key, 'email is in the map twice');
    emails.add(a.email);
    if (!ACCOUNT_STATUS.includes(a.status)) err(key, `status '${a.status}' - allowed ${ACCOUNT_STATUS.join(', ')}`);
    // POUCENI(#1256) upstream: the string "false" is truthy - the type must be boolean (fail closed), every read is only `=== true`.
    if (typeof a.deployerActAs !== 'boolean' || (a.wideRights !== undefined && typeof a.wideRights !== 'boolean')) {
      err(key, `deployerActAs/wideRights must be true/false (deployerActAs is "${a.deployerActAs}" of type ${typeof a.deployerActAs}${a.wideRights !== undefined ? `, wideRights "${a.wideRights}" of type ${typeof a.wideRights}` : ''})`);
    }
    if (a.deployerActAs === true && a.status !== 'exists') err(key, 'deployerActAs on an account that does not exist yet');
    if ((a.status === 'exists' || a.status === 'pending') && !codeConstsOf(a).length) err(key, 'an existing account needs codeConst (the file with the constant its functions use)');
    const appRc = (a.needs ?? []).filter((c) => APP_RC_CAPS.includes(c));
    if (appRc.length && (a.deployerActAs === true || a.wideRights === true || !a.iamScript)) err(key, `needs contains a right on another project (${appRc.join(', ')}) - only an account without deployerActAs and wideRights, with its own iamScript`);
    if (!Array.isArray(a.needs)) err(key, 'needs (array of capabilities) is missing');
    // Wide rights only under the reserved account - otherwise the whole group would get them.
    const wideNeeds = (a.needs ?? []).filter((c) => WIDE_CAPS.includes(c));
    if (wideNeeds.length && a.wideRights !== true) err(key, `needs contains wide rights (${wideNeeds.join(', ')}), but the account has no wideRights - they belong to the reserved account`);
    if (constText) {
      for (const c of codeConstsOf(a)) {
        const text = constText[c.file];
        const want = `export const ${c.name} = '${a.email}';`;
        if (text == null) err(key, `codeConst: file ${c.file} does not exist`);
        else if (!text.includes(want)) err(key, `codeConst: ${c.file} does not contain \`${want}\``);
      }
    }
  }

  // ─── waves ───
  for (const [id, w] of Object.entries(waves)) {
    if (!STATES.includes(w.state)) err(id, `wave state '${w.state}' - allowed ${STATES.join(', ')}`);
    if (!Number.isInteger(w.order)) err(id, 'wave without an order number');
  }
  const orders = Object.values(waves).map((w) => w.order);
  if (new Set(orders).size !== orders.length) err('(waves)', 'two waves have the same order');

  // ─── functions: completeness against the registry ───
  const reg = new Map((registry?.functions ?? []).map((f) => [f.name, f]));
  for (const n of reg.keys()) if (!fns[n]) err(n, 'function is missing from the runtime SA map - add current/target/wave (a new function without an assignment)');
  for (const n of Object.keys(fns)) if (!reg.has(n)) err(n, 'in the runtime SA map but not in the function registry (deleted or renamed?)');

  const waveMembers = new Map();
  for (const [n, e] of Object.entries(fns)) {
    const f = reg.get(n);
    if (!f) continue;
    const okCurrent = e.current === COMPUTE || ['exists', 'pending'].includes(accounts[e.current]?.status);
    if (!okCurrent) err(n, `current '${e.current}' - allowed 'compute' or an existing account (${Object.keys(accounts).filter((k) => accounts[k].status === 'exists').join(', ')})`);
    const okTarget = accounts[e.target] || e.target === 'tbd';
    if (!okTarget) err(n, `target '${e.target}' is neither an account of the map nor 'tbd'`);
    if (e.target === 'tbd' && f.class !== 'frozen') err(n, "target 'tbd' is only for frozen functions");
    if (f.class === 'frozen' && e.current !== COMPUTE) err(n, 'a frozen function must not run under its own account (it is not deployed)');
    const w = waves[e.wave];
    if (!w) { err(n, `wave '${e.wave}' is not in the map`); continue; }
    (waveMembers.get(e.wave) ?? waveMembers.set(e.wave, []).get(e.wave)).push(n);

    const moved = e.current !== COMPUTE;
    if (w.state === 'planned' && moved) err(n, `wave ${e.wave} is 'planned', but the function already runs under ${e.current} - set the wave to in-progress/done`);
    if (w.state === 'done' && e.current !== e.target) err(n, `wave ${e.wave} is 'done', but the function runs under '${e.current}', target '${e.target}'`);
    if (moved && e.current !== e.target && e.target !== 'tbd') err(n, `runs under '${e.current}', but the target is '${e.target}' - switch to the target first`);

    const isFrozenWave = e.wave === 'frozen';
    if (isFrozenWave !== (f.class === 'frozen')) err(n, isFrozenWave ? "wave 'frozen' is only for frozen functions" : 'a frozen function belongs to wave frozen');
    if (f.class === 'critical' && !w.critical) err(n, `critical function in wave ${e.wave}, which is not critical (critical functions deploy one by one, in their own wave)`);
    const wide = (e.flags ?? []).includes('wide');
    if (accounts[e.target]) {
      if (wide && accounts[e.target].wideRights !== true) err(n, `a wide-rights function targets ${e.target}, which has no wideRights - it belongs to the reserved account`);
      if (!wide && accounts[e.target].wideRights === true) err(n, `a function without the wide flag targets ${e.target} (wideRights) - the reserved account is only for wide-rights functions`);
    }
    if (wide && !w.manual) err(n, `a wide-rights function in wave ${e.wave}, which is not manual (deployed by hand)`);

    // ─── capabilities against the account ───
    const inv = inventory?.[n];
    if (inv) {
      const ignored = asSet(e.capsIgnored);
      const caps = inv.caps.filter((c) => c !== 'appProject');
      if (ignored.size && !String(e.capsIgnoredReason ?? '').trim()) err(n, 'capsIgnored without capsIgnoredReason');
      for (const c of ignored) if (!caps.includes(c)) err(n, `capsIgnored '${c}' is stale - the analysis no longer sees it, delete the exception`);
      const allowed = asSet(accounts[e.target]?.needs);
      for (const c of caps) {
        if (!allowed.has(c) && !ignored.has(c) && accounts[e.target]) err(n, `capability '${c}' in the function's closure, but account ${e.target} has no such need - add it with a role proposal, or move the function`);
      }
      const hasWide = caps.some((c) => WIDE_CAPS.includes(c) && !ignored.has(c));
      if (hasWide !== wide) err(n, hasWide ? "the function has wide rights (Auth admin / Secret Manager / Remote Config) - add flags: ['wide']" : "flag 'wide' is stale - the function no longer needs wide rights");
      // A function sets its account by importing the group constant in the file that exports it: import <=> current.
      for (const [key, a] of Object.entries(accounts)) {
        const files = codeConstsOf(a).map((c) => c.file);
        if (!files.length) continue;
        const imports = files.some((f2) => (inv.entryMarkers ?? inv.markers).includes(f2));
        if (imports !== (e.current === key)) {
          err(n, imports
            ? `the code imports ${files.join(' / ')} (sets account ${key}), but the map has current '${e.current}'`
            : `the map says current '${key}', but the code does not import ${files.join(' / ')}`);
        }
      }
    }

    // ─── deep: what actually gets deployed ───
    const ep = endpoints?.[n];
    if (endpoints && ep) {
      const want = e.current === COMPUTE ? '' : accounts[e.current]?.email ?? '';
      const got = ep.serviceAccount ?? '';
      if (got !== want) err(n, `the build sets serviceAccount '${got || '(default compute)'}', the map expects '${want || '(default compute)'}'`);
    }
  }

  // ─── waves: completeness and purity ───
  for (const [id, w] of Object.entries(waves)) {
    const members = waveMembers.get(id) ?? [];
    if (!members.length) err(id, 'empty wave - delete it from the map');
    const classes = new Set(members.map((n) => reg.get(n)?.class));
    if (w.critical && [...classes].some((c) => c !== 'critical')) err(id, 'the wave is critical, but contains non-critical functions too');
    if (!w.critical && classes.has('critical')) err(id, 'the wave is not critical, but contains critical functions');
    const targets = new Set(members.map((n) => fns[n].target));
    if (id !== 'frozen' && targets.size > 1) err(id, `the wave mixes target accounts (${[...targets].join(', ')})`);
  }
  return errors;
}

/** Summary for a document: account -> { functions, by wave, secrets, capabilities }. */
export function summarizeMap({ map, registry, inventory }) {
  const reg = new Map(registry.functions.map((f) => [f.name, f]));
  const out = {};
  for (const [n, e] of Object.entries(map.functions)) {
    const o = (out[e.target] ??= { functions: 0, waves: {}, secrets: new Set(), caps: new Set(), critical: 0, wide: 0, running: 0 });
    o.functions++;
    o.waves[e.wave] = (o.waves[e.wave] ?? 0) + 1;
    for (const s of reg.get(n)?.secrets ?? []) o.secrets.add(s);
    for (const c of inventory?.[n]?.caps ?? []) if (c !== 'appProject' && !(e.capsIgnored ?? []).includes(c)) o.caps.add(c);
    if (reg.get(n)?.class === 'critical') o.critical++;
    if ((e.flags ?? []).includes('wide')) o.wide++;
    if (e.current === e.target) o.running++;
  }
  for (const o of Object.values(out)) { o.secrets = [...o.secrets].sort(); o.caps = [...o.caps].sort(); }
  return out;
}
