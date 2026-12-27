// Adapter options and project data paths. Everything project-specific (project id, region, account prefix, codebase roots,
// data files) comes from teamwain.config.json (`adapterOptions.deploy-firebase`, `files.*`); nothing is hard-coded here.
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { normalizeTargets, validateWebPrefix } from './hosting-config.mjs';
import { resolveFrozen } from './frozen.mjs';

// A numeric host (URL normalises 127.1, 0x7f.1, 2130706433 to dotted form) or a bracketed IPv6 literal.
const isIpLiteral = (h) => /^[0-9.]+$/.test(h) || h.startsWith('[') || h.includes(':');
// Review of PR #39: a public host name - at least one dot, no internal names, no numeric/hex labels.
const HOST_RE = /^(?=.*\.)[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
const isPublicHost = (h) => HOST_RE.test(h) && !isIpLiteral(h) && h !== 'localhost' && !/\.(internal|local|localhost|lan|corp|intranet|svc|home\.arpa)$/.test(h) && !h.split('.').some((l) => /^(0x[0-9a-f]*|[0-9]+)$/.test(l));
// Same patterns as schemas/teamwain.config.schema.json, checked at run time too (a caller may pass a config that skipped the schema).
export const PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
export const REGION_RE = /^[a-z]+-[a-z]+[0-9]+$/;
const CODEBASE_NAME_RE = /^[a-z][a-z0-9-]*$/;

export const OPTIONS_KEY = 'deploy-firebase';
export const DEFAULT_OPTIONS = {
  region: 'us-central1',
  accountPrefix: 'fn-',
  functionUrlTemplate: 'https://{region}-{projectId}.cloudfunctions.net/{name}',
  codebaseRoots: ['functions'],
  codebaseNames: {},
  extraCodebases: [],
  localPackages: {},
  allowedHosts: [],
  buildAccountCheck: true,
  batchSize: 10,
  criticalBatchSize: 6,
  eventCanary: null,
  discoveryTimeout: 300,
  prepareCommand: null,
  checkCommand: null,
  // T2g4b2: the hosting deploy / rollback workflows (target -> directory, optionally { dir, site }) and the web source prefix of the SSR bundle (`extraInputs`).
  hostingTargets: {},
  webPrefix: null,
  // T4g (#171): the locked copy of the code of frozen functions (lib/frozen.mjs `resolveFrozen`); null = this project has none.
  frozen: null,
  preflight: { deployTrees: [], pushTrees: [] },
};

/** One argv item of `prepareCommand` / `checkCommand`: no whitespace or shell characters, no `..`, no absolute path (the same rule as the config schema). */
export const COMMAND_ITEM_RE = /^(?!\/)(?!.*\.\.)[A-Za-z0-9_@%+=:,./-]{1,200}$/;
export const COMMAND_MAX_ITEMS = 16;
/** Programs that would bring a shell back (`sh -c "..."` = a shell string in disguise). */
export const SHELL_PROGRAMS = new Set(['sh', 'bash', 'dash', 'zsh', 'ksh', 'fish', 'csh', 'tcsh', 'cmd', 'powershell', 'pwsh', 'env', 'xargs']);

/** `prepareCommand` / `checkCommand`: `null` (none) or an argv array, run WITHOUT a shell; throws on anything else (fail closed). */
export function validateCommand(value, key) {
  if (value === null || value === undefined) return null;
  const at = `adapterOptions.${OPTIONS_KEY}.${key}`;
  if (!Array.isArray(value) || value.length < 1 || value.length > COMMAND_MAX_ITEMS) throw new Error(`${at}: an argv array of 1-${COMMAND_MAX_ITEMS} strings (program + arguments, no shell string)`);
  if (!value.every((x) => typeof x === 'string' && COMMAND_ITEM_RE.test(x))) throw new Error(`${at}: every item must be a plain word (letters, digits, _ @ % + = : , . / -; no spaces, no shell characters, no "..", no absolute path)`);
  if (value[0].startsWith('-')) throw new Error(`${at}: the first item is the program and must not start with "-"`);
  if (SHELL_PROGRAMS.has(value[0].split('/').pop().replace(/\.(exe|cmd|bat)$/i, '').toLowerCase())) throw new Error(`${at}: the program must not be a shell or a shell launcher (no shell is allowed)`);
  return [...value];
}

/** Adapter context: `{ root, config }`. Without a config the adapter has no project data and reports an empty inventory. */
export function resolveOptions(ctx = {}) {
  const raw = ctx.config?.adapterOptions?.[OPTIONS_KEY] ?? {};
  const opts = { ...DEFAULT_OPTIONS, ...raw };
  // Upstream: critical groups of 6, never more than a normal batch - an unset criticalBatchSize follows a smaller batchSize.
  if (raw.criticalBatchSize === undefined && Number.isInteger(opts.batchSize)) opts.criticalBatchSize = Math.min(DEFAULT_OPTIONS.criticalBatchSize, opts.batchSize);
  // Review of PR #33: values that upstream had as constants are now configurable — validate them (fail closed).
  const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  // Review of PR #41: Firebase docs "deploy functions in groups of 10 or fewer"; upstream critical groups of 6.
  if (!int(opts.batchSize, 1, 10)) throw new Error(`adapterOptions.${OPTIONS_KEY}.batchSize: integer 1–10 (got ${JSON.stringify(opts.batchSize)})`);
  if (!int(opts.criticalBatchSize, 1, Math.min(6, opts.batchSize))) throw new Error(`adapterOptions.${OPTIONS_KEY}.criticalBatchSize: integer 1–6 and at most batchSize`);
  if (typeof opts.buildAccountCheck !== 'boolean') throw new Error(`adapterOptions.${OPTIONS_KEY}.buildAccountCheck: true or false`);
  if (opts.eventCanary !== null && !(typeof opts.eventCanary === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(opts.eventCanary))) throw new Error(`adapterOptions.${OPTIONS_KEY}.eventCanary: a function name or null`);
  if (!int(opts.discoveryTimeout, 1, 3600)) throw new Error(`adapterOptions.${OPTIONS_KEY}.discoveryTimeout: integer 1–3600`);
  const trees = opts.preflight;
  const treeOk = (t) => t && typeof t === 'object' && typeof t.dir === 'string' && (t.dir === '.' || /^(?!\/)(?!.*(^|\/)\.\.(\/|$))[A-Za-z0-9._\/-]+$/.test(t.dir)) && typeof t.why === 'string' && t.why.length > 0 && t.why.length <= 200;
  for (const k of ['deployTrees', 'pushTrees']) {
    if (!trees || typeof trees !== 'object' || !Array.isArray(trees[k] ?? []) || !(trees[k] ?? []).every(treeOk)) throw new Error(`adapterOptions.${OPTIONS_KEY}.preflight.${k}: a list of { dir, why } (dir relative inside the project)`);
  }
  opts.prepareCommand = validateCommand(opts.prepareCommand, 'prepareCommand');
  opts.checkCommand = validateCommand(opts.checkCommand, 'checkCommand');
  opts.hostingTargets = normalizeTargets(opts.hostingTargets);
  opts.webPrefix = validateWebPrefix(opts.webPrefix);
  opts.frozen = resolveFrozen(opts.frozen);
  opts.preflight = { deployTrees: trees.deployTrees ?? [], pushTrees: trees.pushTrees ?? [] };
  if (ctx.config && !opts.projectId) throw new Error(`adapterOptions.${OPTIONS_KEY}.projectId is required`);
  for (const [rel, name] of Object.entries(opts.codebaseNames ?? {})) {
    if (typeof name !== 'string' || !CODEBASE_NAME_RE.test(name)) throw new Error(`adapterOptions.${OPTIONS_KEY}.codebaseNames["${rel}"]: a codebase name (lower-case letters, digits, dashes)`);
  }
  for (const [name, p] of Object.entries(opts.localPackages ?? {})) {
    if (typeof p !== 'string' || isAbsolute(p) || p.split('/').includes('..') || p.startsWith('./')) throw new Error(`adapterOptions.${OPTIONS_KEY}.localPackages["${name}"]: relative path inside the project (no .., no absolute path)`);
  }
  if (!Array.isArray(opts.allowedHosts) || !opts.allowedHosts.every((h) => typeof h === 'string' && isPublicHost(h))) {
    throw new Error(`adapterOptions.${OPTIONS_KEY}.allowedHosts: lower-case public host names (a dot, no IP literal, no port, no scheme, no internal name)`);
  }
  if (opts.projectId !== undefined && (typeof opts.projectId !== 'string' || !PROJECT_ID_RE.test(opts.projectId))) throw new Error(`adapterOptions.${OPTIONS_KEY}.projectId is not a valid project id`);
  if (typeof opts.region !== 'string' || !REGION_RE.test(opts.region)) throw new Error(`adapterOptions.${OPTIONS_KEY}.region is not a valid region`);
  if (typeof opts.functionUrlTemplate !== 'string' || !/^https:\/\/[^/]*$|^https:\/\/[^/]*\//.test(opts.functionUrlTemplate) || /^https:\/\/[^/]*\{name\}/.test(opts.functionUrlTemplate)) {
    throw new Error(`adapterOptions.${OPTIONS_KEY}.functionUrlTemplate: https URL without {name} in the host`);
  }
  if (ctx.config) {
    const root = projectRootOf(ctx);
    for (const [name, p] of Object.entries(opts.localPackages ?? {})) {
      for (const f of [p, join(p, 'src')]) realInside(root, f, `adapterOptions.${OPTIONS_KEY}.localPackages["${name}"]`);
    }
  }
  return opts;
}

export const projectRootOf = (ctx = {}) => resolve(ctx.root ?? process.cwd());

/** Absolute path of `files.<name>` inside the project root (no `..`, no symlink out), or null when the config does not name it. */
export function dataPath(ctx, name) {
  const rel = ctx.config?.files?.[name];
  if (!rel) return null;
  // T12a4: `ctx.dataRoot` = the trusted copy the project DATA is read from (the endpoint scan in the gate); `ctx.root` stays the tree that is scanned.
  const root = ctx.dataRoot ? resolve(ctx.dataRoot) : projectRootOf(ctx);
  const abs = resolve(root, rel);
  const back = relative(root, abs);
  if (!isInside(root, abs)) throw new Error(`files.${name} points outside the project root: ${rel}`);
  if (isDangling(abs)) throw new Error(`files.${name} is a symlink to a missing target (refused): ${rel}`);
  if (existsSync(abs) && realpathSync(abs) !== join(realpathSync(root), back)) throw new Error(`files.${name} resolves outside the project root (symlink): ${rel}`);
  return abs;
}

/** Read a project data JSON named in `files.<name>`; null when not configured, an error when configured but missing/broken (fail closed). */
export function readData(ctx, name) {
  const abs = dataPath(ctx, name);
  if (!abs) return null;
  if (!existsSync(abs)) throw new Error(`files.${name}: ${abs} does not exist`);
  try {
    return JSON.parse(readFileSync(abs, 'utf8'));
  } catch (e) {
    throw new Error(`files.${name}: not valid JSON (${abs}): ${e.message}`);
  }
}

/** Account e-mail domain of the project's service accounts. */
export const serviceAccountDomain = (projectId) => `@${projectId}.iam.gserviceaccount.com`;

/** `{region}`, `{projectId}`, `{name}` placeholders of `functionUrlTemplate`. */
export function functionUrl(opts, name) {
  return opts.functionUrlTemplate.replaceAll('{region}', opts.region).replaceAll('{projectId}', opts.projectId ?? '').replaceAll('{name}', name);
}

/** Absolute path of `rel` under `root`; when it exists its realpath must stay inside the real root (a symlink out is an error). */
export function realInside(root, rel, label) {
  const abs = resolve(root, rel);
  // Review of PR #44: a symlink whose target does not exist passes `existsSync` as "missing" - a later write would create the target outside.
  if (isDangling(abs)) throw new Error(`${label} is a symlink to a missing target (refused): ${rel}`);
  if (existsSync(abs) && !isInside(realpathSync(root), realpathSync(abs))) throw new Error(`${label} resolves outside the project root (symlink): ${rel}`);
  return abs;
}
const isDangling = (abs) => Boolean(lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink()) && !existsSync(abs);
const isInside = (base, target) => { const r = relative(base, target); return r === '' || (r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r)); };

/** Hosts HTTP checks may call: the host of `functionUrlTemplate` plus `allowedHosts`. */
export function allowedHostsOf(opts) {
  const at = `adapterOptions.${OPTIONS_KEY}.functionUrlTemplate`;
  let a; let b;
  try { a = new URL(functionUrl(opts, 'probe')); b = new URL(functionUrl(opts, 'probe2')); } catch { throw new Error(`${at} is not a valid URL`); }
  // Verifier of PR #39: the template host must not depend on the function name (`https:////{name}.x/`), carry userinfo or a port.
  if (a.hostname !== b.hostname) throw new Error(`${at}: {name} must not be part of the host`);
  if (a.username || a.password || a.port) throw new Error(`${at}: no userinfo or port in the host`);
  const host = a.hostname;
  if (!isPublicHost(host)) throw new Error(`${at}: host ${host} is not a public host name`);
  return new Set([host, ...opts.allowedHosts]);
}

/**
 * An HTTP-check URL must be https, on an allowed host, with no userinfo, no port and no IP literal (fail closed; also stops a
 * project file from pointing the smoke checks at an internal address).
 */
export function assertSafeCheckUrl(url, hosts, label) {
  // Review of PR #39: WHATWG URL drops tabs/newlines and treats `\\` as `/`, other clients do not - refuse such strings, return the parsed href.
  if (typeof url !== 'string' || /[\\\s\x00-\x1f\x7f]/.test(url)) throw new Error(`${label}: url must not contain backslashes, whitespace or control characters`);
  let u;
  try { u = new URL(url); } catch { throw new Error(`${label}: url is not a valid URL`); }
  if (u.protocol !== 'https:') throw new Error(`${label}: url must be https`);
  if (u.username || u.password) throw new Error(`${label}: url must not contain userinfo`);
  if (u.port || /^https:\/\/[^/?#]*:\d*(?:[/?#]|$)/i.test(url)) throw new Error(`${label}: url must not contain a port`);
  if (isIpLiteral(u.hostname)) throw new Error(`${label}: url must not use an IP literal`);
  if (!hosts.has(u.hostname)) throw new Error(`${label}: host ${u.hostname} is not in allowedHosts`);
  return u.href;
}

/** Firebase codebase name of a codebase root: `codebaseNames[<root dir>]`, else the last path segment (`functions` stays `functions`; map it to `default` there). */
export const codebaseNameOf = (opts, rel) => opts.codebaseNames?.[rel] ?? rel.split('/').pop();
