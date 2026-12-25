// Ported from <upstream> scripts/deploy/lib/fast-steps.mjs and server-steps.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Steps of the fast deploy - a PURE function, no disk and no network. Takes the window plan, the runtime-account map and the registry
// and returns the order of steps (data only, nothing is run):
//   1. event-canary  the configured canary event function alone (it checks the Eventarc trigger under the new account)
//   2. event         other event functions (Firestore/Pub/Sub/Storage), per account
//   3. callable      callable and HTTP functions (normal), per account
//   4. schedule      scheduled functions (normal), per account
//   5. critical      critical functions, per account in groups of at most `maxCritical`
//   6. admin         an account with `wideRights`: callable, schedules, critical (one at a time) - last
// Firebase docs: "deploy functions in groups of 10 or fewer", otherwise HTTP 429/500 from write quotas. So an account group is split
// into sub-groups (steps) of at most `maxPerCommand`, critical of at most `maxCritical`. Sub-groups of one group share `group`,
// `part`/`parts` and `groupNames`; `groupLast` is set on the last only (smoke and logs run after the whole group).
// A `--only` value longer than `maxChars` is split (a command line length limit of some shells).
import { UNIT_STATUS } from '#core/adapters/contract.mjs';

export const CRITICAL_GROUP = 6;
export const MAX_PER_COMMAND = 10;
export const ONLY_MAX_CHARS = 6500;
const DEPLOYABLE = new Set([UNIT_STATUS.new, UNIT_STATUS.moved, UNIT_STATUS.changed]);
const EVENT_TRIGGERS = new Set(['firestore', 'pubsub', 'event', 'storage']);

/** Named form `functions:<codebase>:<fn>` (not `functions:<codebase>` - firebase-tools #7904). */
export const onlyArg = (codebase, names) => names.map((n) => `functions:${codebase}:${n}`).join(',');

const chunkByLength = (codebase, names, max) => {
  const out = []; let cur = [];
  for (const n of names) {
    if (cur.length && onlyArg(codebase, [...cur, n]).length > max) { out.push(cur); cur = []; }
    cur.push(n);
  }
  if (cur.length) out.push(cur);
  return out;
};

/**
 * @param plan             window plan `{ rows, errors }` (rows with the core's UNIT_STATUS)
 * @param map              runtime-account file (files.runtimeSa)
 * @param registry         functions registry (files.functionsRegistry)
 * @param codebase         `'all'` or a codebase name
 * @param only             array of names, or null = everything from the plan
 * @param eventCanary      name of the canary event function, or null
 * @param includeCritical  false = critical functions are skipped (returned in `skipped`)
 * @param includeAdmin     false = functions of a `wideRights` account are skipped
 * @param actAsOnly        true = only accounts with `deployerActAs` (others go to `skipped`)
 * @param buildMigrated    Set of names with the dedicated build account, or null; only with `actAsOnly`: others go to `skipped`
 * @returns `{ steps, skipped, errors }`
 */
export function buildFastSteps({ plan, map, registry, codebase = 'all', only = null, eventCanary = null, includeCritical = true,
  includeAdmin = true, actAsOnly = false, buildMigrated = null, maxCritical = CRITICAL_GROUP, maxPerCommand = MAX_PER_COMMAND, maxChars = ONLY_MAX_CHARS }) {
  const errors = [];
  if (plan.errors?.length) errors.push(...plan.errors);
  if (plan.exitCode) errors.push(`the plan ended with exit ${plan.exitCode}`);
  if (errors.length) return { steps: [], skipped: [], errors };

  const reg = new Map(registry.functions.map((f) => [f.name, f]));
  const inScope = (r) => codebase === 'all' || (r.codebase ?? reg.get(r.name)?.codebase) === codebase;
  const deployable = plan.rows.filter((r) => DEPLOYABLE.has(r.status) && inScope(r));
  const wanted = only ? new Set(only) : null;
  if (wanted) {
    const known = new Set(deployable.map((r) => r.name));
    for (const n of wanted) if (!known.has(n)) errors.push(`${n}: not NEW/MOVED/CHANGED in the plan for codebase '${codebase}'`);
    if (errors.length) return { steps: [], skipped: [], errors };
  }

  const items = [];
  const skipped = [];
  for (const r of deployable) {
    if (wanted && !wanted.has(r.name)) continue;
    const m = map.functions?.[r.name];
    const f = reg.get(r.name);
    if (!m || !f) { errors.push(`${r.name}: missing in the runtime-account map or in the registry`); continue; }
    if (f.class === 'frozen') { errors.push(`${r.name}: a frozen function is not deployed by the fast deploy`); continue; }
    const account = map.accounts?.[m.target];
    items.push({ name: r.name, codebase: r.codebase ?? f.codebase, account: m.target, admin: account?.wideRights === true, critical: f.class === 'critical',
      trigger: f.trigger, actAs: account?.deployerActAs === true });
  }
  if (errors.length) return { steps: [], skipped: [], errors };

  const wave = (acc) => Object.entries(map.waves ?? {}).filter(([id]) => Object.values(map.functions).some((e) => e.target === acc && e.wave === id))
    .reduce((min, [, w]) => Math.min(min, w.order), 1e9);
  const byAccountOrder = (a, b) => wave(a) - wave(b) || (a < b ? -1 : 1);

  const take = [];
  for (const it of items) {
    if (actAsOnly && !it.actAs) { skipped.push({ reason: `account ${it.account} has no actAs for the deployer`, names: [it.name] }); continue; }
    if (actAsOnly && buildMigrated && !buildMigrated.has(it.name)) {
      skipped.push({ reason: 'the build account is the default compute account (not in the build-account list) - new function, separate path', names: [it.name] });
      continue;
    }
    if (!includeAdmin && it.admin) { skipped.push({ reason: 'admin (wide rights) - dedicated admin path', names: [it.name] }); continue; }
    if (!includeCritical && it.critical) { skipped.push({ reason: 'critical without includeCritical', names: [it.name] }); continue; }
    take.push(it);
  }

  const steps = [];
  let groupSeq = 0;
  const push = (kind, phase, cb, account, names) => {
    if (!names.length) return;
    const cap = kind === 'critical' ? maxCritical : maxPerCommand;
    const parts = [];
    for (let i = 0; i < names.length; i += cap) parts.push(...chunkByLength(cb, names.slice(i, i + cap), maxChars));
    const group = ++groupSeq;
    parts.forEach((part, idx) => steps.push({
      kind, phase, codebase: cb, account, names: part, only: onlyArg(cb, part),
      group, part: idx + 1, parts: parts.length, groupLast: idx === parts.length - 1, groupNames: names,
    }));
  };
  const isEvent = (it) => EVENT_TRIGGERS.has(it.trigger);
  const groups = (list) => {
    const m = new Map();
    for (const it of list) {
      const k = `${it.codebase}\t${it.account}`;
      (m.get(k) ?? m.set(k, []).get(k)).push(it);
    }
    return [...m].map(([k, v]) => ({ codebase: k.split('\t')[0], account: k.split('\t')[1], items: v }))
      .sort((a, b) => byAccountOrder(a.account, b.account) || (a.codebase < b.codebase ? -1 : 1));
  };
  const sorted = (g) => g.items.map((i) => i.name).sort();

  const canary = eventCanary ? take.find((it) => it.name === eventCanary && !it.critical && !it.admin) : null;
  if (canary) push('batch', 'event-canary', canary.codebase, canary.account, [canary.name]);
  const rest = take.filter((it) => it !== canary);

  const normal = rest.filter((it) => !it.admin && !it.critical);
  for (const g of groups(normal.filter(isEvent))) push('batch', 'event', g.codebase, g.account, sorted(g));
  for (const g of groups(normal.filter((it) => !isEvent(it) && it.trigger !== 'schedule'))) push('batch', 'callable', g.codebase, g.account, sorted(g));
  for (const g of groups(normal.filter((it) => it.trigger === 'schedule'))) push('batch', 'schedule', g.codebase, g.account, sorted(g));
  for (const g of groups(rest.filter((it) => it.critical && !it.admin))) {
    const names = sorted(g);
    for (let i = 0; i < names.length; i += maxCritical) push('critical', 'critical', g.codebase, g.account, names.slice(i, i + maxCritical));
  }
  const admin = rest.filter((it) => it.admin);
  for (const g of groups(admin.filter((it) => !it.critical && !isEvent(it) && it.trigger !== 'schedule'))) push('batch', 'admin-callable', g.codebase, g.account, sorted(g));
  for (const g of groups(admin.filter((it) => !it.critical && (isEvent(it) || it.trigger === 'schedule')))) push('batch', 'admin-schedule', g.codebase, g.account, sorted(g));
  for (const it of admin.filter((i) => i.critical).sort((a, b) => (a.name < b.name ? -1 : 1))) push('critical', 'admin-critical', it.codebase, it.account, [it.name]);

  return { steps, skipped, errors };
}
