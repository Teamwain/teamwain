// core/init/server-runners.mjs - renders the server templates of the self-hosted runners (templates/server/runner-pool, templates/server/ctl-runner) from `config.servers.*`
// into `deploy/server/runner-pool/` and `deploy/server/ctl-runner/` of a project. Pure: reads only the template directory, core/runners and the schema; never the project,
// never executes anything. Defaults are the `x-default` values of the schema (an absent `servers` stays absent). Fail closed: any placeholder left over (except the install-time
// ones that install.sh fills in on the server) or an unsafe word = an error, nothing is rendered. The pool manager sources (decide.mjs, pool.mjs, pool-github.mjs) are copied verbatim.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadSchema } from '#core/config/index.mjs';
import { allowLines, checkExtra, renamedDeployRows } from '#core/runners/ctl-allow.mjs';
import { renderText } from './server-render.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const TEMPLATES_DIR = join(ROOT, 'templates');
const RUNNERS_DIR = join(ROOT, 'core', 'runners');
export const POOL_TEMPLATES = 'server/runner-pool';
export const CTL_TEMPLATES = 'server/ctl-runner';
export const POOL_TARGET = 'deploy/server/runner-pool';
export const CTL_TARGET = 'deploy/server/ctl-runner';
const POOL_SOURCES = ['decide.mjs', 'pool.mjs', 'pool-github.mjs']; // copied verbatim next to the templates
/** Placeholders that survive the render: install.sh fills them in on the server. */
const INSTALL_TIME = ['NODE', 'PREFIX', 'STATE', 'CONFIG', 'TOOLS_PATH'];
const BASE_FORBIDDEN = ['ubuntu']; // the login user of a typical server image; the project list is added
const SAFE = /^[A-Za-z0-9._/@:-]+$/;

/** x-default of every property of an object schema (a nested object schema gets its own x-default as a whole). */
function defaultsOf(spec) {
  const out = {};
  for (const [k, v] of Object.entries(spec.properties ?? {})) if ('x-default' in v) out[k] = structuredClone(v['x-default']);
  return out;
}
export const withDefaults = (given, spec) => ({ ...defaultsOf(spec), ...(given ?? {}) });

/** All values of `servers.runnerPool` / `servers.ctlRunner` (the project value, else the schema default); null for a section the project did not ask for. */
export function runnerValues(config, schema = loadSchema()) {
  const specs = schema.properties?.servers?.properties ?? {};
  const given = config?.servers;
  if (given === null || typeof given !== 'object' || Array.isArray(given)) throw new Error('servers: expected an object (use {} with runnerPool / ctlRunner inside)');
  const ctl = given.ctlRunner === undefined ? null : withDefaults(given.ctlRunner, specs.ctlRunner);
  const pool = given.runnerPool === undefined ? null : withDefaults(given.runnerPool, specs.runnerPool);
  if (ctl) ctl.labels ??= ['self-hosted', 'Linux', ctl.label];
  if (pool) {
    pool.repos ??= [{ repo: config.project.repo, labels: ['teamwain-ci'] }];
    if (given.runnerPool.ctlLabel === undefined && ctl) pool.ctlLabel = ctl.label; // the pool must not serve the label the control runner registers
    if (ctl && pool.ctlLabel !== ctl.label) throw new Error(`servers.runnerPool.ctlLabel (${pool.ctlLabel}) must equal servers.ctlRunner.label (${ctl.label}): the pool never serves the control runner`);
    if (pool.deployLabel === pool.ctlLabel) throw new Error('servers.runnerPool: ctlLabel and deployLabel must differ');
    for (const r of pool.repos) for (const l of r.labels) if ([pool.ctlLabel, pool.deployLabel, ...pool.deniedLabels].some((d) => d.toLowerCase() === l.toLowerCase())) throw new Error(`servers.runnerPool.repos: label ${l} of ${r.repo} is a denied label`);
    if (pool.stateDir.startsWith('/ho' + 'me/') || pool.stateDir.startsWith('/root')) throw new Error('servers.runnerPool.stateDir must not be under /home or /root');
  }
  return { pool, ctl };
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hidden = (list) => list.map((p) => ` -${p}`).join('');

function poolVars(v, ctlV, config) {
  const unitHidden = [v.configDir, ...(ctlV ? [ctlV.configDir] : []), ...v.hiddenPaths];
  return {
    UNIT_PREFIX: v.unitPrefix, JOB_USER: v.jobUser, SLICE: v.slice, POOL_PREFIX: v.prefix, POOL_STATE: v.stateDir, POOL_CONFIG: v.configDir, RUNTIME_DIR: v.runtimeDir,
    FIREWALL_UNIT: v.firewallUnit, CHAIN_OUT: v.egressChains.out, CHAIN_NAT: v.egressChains.nat, CHAIN_OUT6: v.egressChains.out6,
    REPO_RE: `^(${v.repos.map((r) => esc(r.repo)).join('|')})$`, DENIED_LABELS: [v.ctlLabel, v.deployLabel, ...v.deniedLabels].join(' '),
    FORBIDDEN_GROUPS: [...BASE_FORBIDDEN, ...v.forbiddenGroups].join(' '), CTL_LABEL: v.ctlLabel, DEPLOY_LABEL: v.deployLabel,
    ON_FAILURE: v.onFailureUnit ? `OnFailure=${v.onFailureUnit}%n.service` : null, _hidden: unitHidden, _project: config.project.repo,
  };
}
function ctlVars(v, config, pool, releaseTrain) {
  return {
    UNIT_PREFIX: v.unitPrefix, CTL_USER: v.user, CTL_LABEL: v.label, CTL_LABELS_JSON: JSON.stringify(v.labels), CTL_PREFIX: v.prefix, CTL_STATE: v.stateDir, CTL_CONFIG: v.configDir, TOOLS_DIR: v.toolsDir,
    CTL_REPO: config.project.repo, BRANCH: config.project.defaultBranch ?? 'main',
    FORBIDDEN_GROUPS: [...BASE_FORBIDDEN, ...(pool ? [pool.jobUser] : []), ...v.forbiddenGroups].join(' '),
    HIDDEN_PATHS: hidden([...(pool ? [pool.configDir] : []), ...v.hiddenPaths]), CTL_ALLOW: allowLines([...renamedDeployRows(releaseTrain), ...(v.extraAllow ?? []).map(checkExtra)]),
    ON_FAILURE: v.onFailureUnit ? `OnFailure=${v.onFailureUnit}%n.service` : null,
  };
}

/** One template text -> rendered text (install-time placeholders stay). */
const render = (text, vars, name) => renderText(text, vars, name, INSTALL_TIME);

function renderDir(templatesRel, target, vars, templatesDir, extras = []) {
  const dir = join(templatesDir, templatesRel);
  const files = [];
  for (const name of readdirSync(dir).sort()) {
    const src = join(dir, name);
    const text = render(readFileSync(src, 'utf8'), vars, name);
    files.push({ path: `${target}/${render(name, vars, `file name ${name}`)}`, text, mode: statSync(src).mode & 0o111 ? 0o755 : 0o644, template: `${templatesRel}/${name}` });
  }
  for (const [name, text] of extras) files.push({ path: `${target}/${name}`, text, mode: 0o644, template: name.endsWith('.json') ? `${templatesRel}/(pool.config.json)` : `core/runners/${name}` });
  return files;
}

/** The `pool.config.json` the manager reads: the project values minus everything that only the templates need. */
export function poolConfigJson(v) {
  const keep = ['mode', 'unitPrefix', 'jobUser', 'slice', 'ctlLabel', 'deployLabel', 'baseLabels', 'deniedLabels', 'repos', 'priority', 'heavyWorkflows', 'classes', 'thresholds', 'totalMax', 'pollSec', 'maxCallsPerHour', 'idleTimeoutSec', 'runtimeMaxSec', 'readOnlyBinds'];
  const cfg = Object.fromEntries(keep.map((k) => [k, v[k]]));
  cfg.hiddenPaths = [v.configDir, ...v.hiddenPaths];
  return `${JSON.stringify(cfg, null, 2)}\n`;
}

/**
 * @param {object} config validated config with `servers`
 * @returns {{ files: { path: string, text: string, mode: number, template: string }[], errors: string[] }}
 */
export function renderRunnerTemplates(config, { templatesDir = TEMPLATES_DIR, runnersDir = RUNNERS_DIR, schema, releaseTrain } = {}) {
  const files = [];
  const errors = [];
  try {
    const { pool, ctl } = runnerValues(config, schema);
    const check = (vars) => { for (const [k, x] of Object.entries(vars)) if (!k.startsWith('_') && typeof x === 'string' && k !== 'ON_FAILURE' && k !== 'CTL_ALLOW' && k !== 'REPO_RE' && k !== 'CTL_LABELS_JSON' && k !== 'HIDDEN_PATHS') for (const w of x.split(' ')) if (w && !SAFE.test(w)) throw new Error(`servers: value of ${k} has an unsafe word ${JSON.stringify(w)}`); };
    if (pool) {
      const vars = poolVars(pool, ctl, config); check(vars);
      const sources = POOL_SOURCES.map((n) => [n, readFileSync(join(runnersDir, n), 'utf8')]);
      files.push(...renderDir(POOL_TEMPLATES, POOL_TARGET, vars, templatesDir, [...sources, ['pool.config.json', poolConfigJson(pool)]]));
    }
    if (ctl) { const vars = ctlVars(ctl, config, pool, releaseTrain); check(vars); files.push(...renderDir(CTL_TEMPLATES, CTL_TARGET, vars, templatesDir)); }
  } catch (e) { return { files: [], errors: [e.message] }; }
  return { files, errors };
}
