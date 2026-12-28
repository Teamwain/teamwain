// scripts/release/compat.mjs — T74b (#643): guard for the compatibility of the library workflows (`teamwain-lib-*.yml`).
// Projects call them as `teamwain-lib-<x>.yml@<tag>`; a removed workflow/input/secret/output, a changed type or a new REQUIRED input/secret
// breaks every job of a project after its pin moves. The contract is compared with a committed baseline; a break is allowed only across a
// major version (for 0.x: across a minor). Pure functions, no network, no git.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { LIB_WORKFLOWS } from '../../core/rename/lib-names.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const WORKFLOWS_DIR = join('.github', 'workflows');
export const BASELINE_FILE = join('scripts', 'release', 'compat-baseline.json');
const sortKeys = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

// GITHUB_TOKEN permission scopes: scope -> levels the scope accepts (docs.github.com "Workflow syntax for GitHub Actions" -> permissions;
// the docs page was unreachable from the fixing session, so the list follows the review of #676 and the 12/2026 docs: `models` is read/none).
// `read-all` gives each scope its read level (none when read is not accepted), `write-all` its highest level.
export const PERMISSION_LEVELS = {
  actions: ['read', 'write'], 'artifact-metadata': ['read', 'write'], attestations: ['read', 'write'], checks: ['read', 'write'],
  'code-quality': ['read', 'write'], contents: ['read', 'write'], 'copilot-requests': ['write'], deployments: ['read', 'write'],
  discussions: ['read', 'write'], 'id-token': ['write'], issues: ['read', 'write'], models: ['read'], packages: ['read', 'write'],
  pages: ['read', 'write'], 'pull-requests': ['read', 'write'], 'security-events': ['read', 'write'], statuses: ['read', 'write'],
  'vulnerability-alerts': ['read'],
};
export const PERMISSION_SCOPES = Object.keys(PERMISSION_LEVELS);
const LEVEL = { none: 0, read: 1, write: 2 };
const rank = (l) => LEVEL[l] ?? 0;
export const INHERIT = 'inherit';
/** Key marking "some jobs declare no block" inside an otherwise explicit permission object (mixed workflow). */
export const INHERIT_KEY = '*';

/** One `permissions:` value as `{scope: level}` (non-none scopes only; `{}`/missing scope = none). */
function expandPermissions(p) {
  if (p === 'read-all' || p === 'write-all') {
    const out = {};
    for (const [s, levels] of Object.entries(PERMISSION_LEVELS)) {
      const l = p === 'read-all' ? (levels.includes('read') ? 'read' : null) : levels[levels.length - 1];
      if (l) out[s] = l;
    }
    return out;
  }
  const out = {};
  for (const [k, v] of Object.entries(p && typeof p === 'object' ? p : {})) if (String(v) !== 'none') out[k] = String(v);
  return out;
}

/**
 * Permissions the called workflow may request: a union (max level per scope) of the effective block of every job.
 * Effective block = job `permissions`, else workflow `permissions`, else nothing declared (the caller's grant applies).
 * No job declares -> `"inherit"`; only some -> the union of the explicit jobs plus `"*": "inherit"` (explicit scopes stay comparable).
 * Ref: docs.github.com "Reusing workflows" (access and permissions), "Assigning permissions to jobs".
 */
function permissionsOf(doc) {
  const union = {}; let inherits = false; let explicit = false;
  for (const job of Object.values(doc?.jobs ?? {})) {
    const p = job?.permissions !== undefined ? job.permissions : doc?.permissions;
    if (p === undefined || p === null) { inherits = true; continue; }
    explicit = true;
    for (const [k, l] of Object.entries(expandPermissions(p))) if (rank(l) > rank(union[k])) union[k] = l;
  }
  if (inherits && !explicit) return INHERIT;
  return sortKeys(inherits ? { ...union, [INHERIT_KEY]: INHERIT } : union);
}

/** Contract of one workflow YAML text: inputs, secrets, outputs of `on.workflow_call` and the permissions of its jobs. */
export function contractOf(text, name = 'workflow') {
  const doc = parse(text);
  const wc = doc?.on?.workflow_call;
  if (wc === undefined) throw new Error(`${name}: no on.workflow_call`);
  const inputs = {}; const secrets = {};
  for (const [k, v] of Object.entries(wc?.inputs ?? {})) {
    inputs[k] = { required: v?.required === true, hasDefault: v?.default !== undefined, type: String(v?.type ?? '') };
  }
  for (const [k, v] of Object.entries(wc?.secrets ?? {})) secrets[k] = { required: v?.required === true };
  return { inputs: sortKeys(inputs), secrets: sortKeys(secrets), outputs: Object.keys(wc?.outputs ?? {}).sort(), permissions: permissionsOf(doc) };
}

/** Contract of every library workflow under `dir` (repo root); a missing file is a hard error. */
export function extractContract(dir = ROOT, names = LIB_WORKFLOWS) {
  const out = {};
  for (const x of [...names].sort()) {
    const f = join(dir, WORKFLOWS_DIR, `teamwain-lib-${x}.yml`);
    if (!existsSync(f)) throw new Error(`missing library workflow: ${f}`);
    out[x] = contractOf(readFileSync(f, 'utf8'), f);
  }
  return out;
}

/** Splits a stored value into `{ inherit, scopes }` (`"inherit"`, a plain object, or an object with the `*` marker). */
const splitPerms = (p) => (p === INHERIT ? { inherit: true, scopes: {} }
  : { inherit: p[INHERIT_KEY] === INHERIT, scopes: Object.fromEntries(Object.entries(p).filter(([k]) => k !== INHERIT_KEY)) });

/**
 * A scope whose level rose breaks callers with a fixed `permissions` block. A baseline entry without `permissions` is not checked.
 * Explicit scopes are always compared, also in a mixed workflow. Where the base inherits the caller's grant (unknown), every `write`
 * counts as a rise (conservative; read is the common default). Known limit: a job that itself `uses:` another workflow is not checked transitively.
 */
function permissionViolations(name, bp, hp, v) {
  if (bp === undefined || hp === undefined) return;
  const b = splitPerms(bp); const h = splitPerms(hp);
  for (const [k, l] of Object.entries(h.scopes)) {
    const known = b.scopes[k];
    const was = known ?? (b.inherit ? (l === 'write' ? 'none' : l) : 'none');
    if (rank(l) > rank(was)) v.push(`${name}: permission "${k}" ${was} -> ${l}`);
  }
}

/** Breaking changes from `base` to `head` contract, as human-readable lines (empty = compatible). */
export function diffContract(base, head) {
  const v = [];
  for (const [name, b] of Object.entries(base)) {
    const h = head[name];
    if (!h) { v.push(`${name}: workflow removed`); continue; }
    for (const [k, bi] of Object.entries(b.inputs)) {
      const hi = h.inputs[k];
      if (!hi) { v.push(`${name}: input "${k}" removed`); continue; }
      if (hi.type !== bi.type) v.push(`${name}: input "${k}" type ${bi.type || '-'} -> ${hi.type || '-'}`);
      if (hi.required && !hi.hasDefault && !(bi.required && !bi.hasDefault)) v.push(`${name}: input "${k}" became required`);
    }
    for (const [k, bs] of Object.entries(b.secrets)) {
      const hs = h.secrets[k];
      if (!hs) v.push(`${name}: secret "${k}" removed`);
      else if (hs.required && !bs.required) v.push(`${name}: secret "${k}" became required`);
    }
    permissionViolations(name, b.permissions, h.permissions, v);
    for (const o of b.outputs) if (!h.outputs.includes(o)) v.push(`${name}: output "${o}" removed`);
    for (const [k, hi] of Object.entries(h.inputs)) {
      if (!b.inputs[k] && hi.required && !hi.hasDefault) v.push(`${name}: new required input "${k}" without default`);
    }
    for (const [k, hs] of Object.entries(h.secrets)) {
      if (!b.secrets[k] && hs.required) v.push(`${name}: new required secret "${k}"`);
    }
  }
  for (const name of Object.keys(head)) {
    if (base[name]) continue;
    const h = head[name];
    for (const [k, hi] of Object.entries(h.inputs)) if (hi.required && !hi.hasDefault) v.push(`${name}: new workflow, required input "${k}" without default`);
  }
  return v;
}

const parts = (s) => String(s).split('.').map((n) => Number.parseInt(n, 10) || 0);
/** The "major part" of a version: major, or major.minor for 0.x. */
export const majorPart = (ver) => { const [a, b] = parts(ver); return a === 0 ? `0.${b}` : String(a); };
/** True when `head` version is in a different major part than `base` (breaks are then allowed). */
export const majorChanged = (baseVer, headVer) => majorPart(baseVer) !== majorPart(headVer);

/** Full check: `{ violations, allowed, warning }`; breaks pass only across a major part and then carry a warning. */
export function checkCompat(baseline, head, version) {
  const violations = diffContract(baseline.contract, head);
  const allowed = violations.length > 0 && majorChanged(baseline.version, version);
  const warning = majorChanged(baseline.version, version)
    ? `Version ${baseline.version} -> ${version} changed its major part: regenerate the baseline with "npm run compat:snapshot".` : '';
  return { violations, allowed, ok: violations.length === 0 || allowed, warning };
}

/** Stable text: one line per workflow (small diffs, max 350 lines per file). */
export const formatBaseline = ({ version, contract }) => `{\n  "version": ${JSON.stringify(version)},\n  "contract": {\n${
  Object.keys(contract).sort().map((k) => `    ${JSON.stringify(k)}: ${JSON.stringify(contract[k])}`).join(',\n')}\n  }\n}\n`;

export function main(argv = process.argv.slice(2)) {
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  const head = extractContract(ROOT);
  const file = join(ROOT, BASELINE_FILE);
  if (argv.includes('--write')) {
    writeFileSync(file, formatBaseline({ version, contract: head }));
    console.log(`baseline written: ${BASELINE_FILE} (${Object.keys(head).length} workflows, version ${version})`);
    return 0;
  }
  const r = checkCompat(JSON.parse(readFileSync(file, 'utf8')), head, version);
  for (const l of r.violations) console.log(`BREAKING: ${l}`);
  if (r.warning) console.log(`WARNING: ${r.warning}`);
  if (!r.ok) console.log('Library workflow contract broke without a major version bump (0.x: minor).');
  return r.ok ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main());
