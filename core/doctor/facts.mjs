// core/doctor/facts.mjs — everything doctor reads from a project, once, READ-ONLY (through the symlink checks of core/init). The checks work on this plain object.
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { loadProjectConfig, loadProjectFile, readDispatchSource } from '#core/config/index.mjs';
import { realRoot, readText, stateOf } from '#core/init/fs-safe.mjs';
import { loadManifest, loadVars } from '#core/init/project.mjs';
import { takeoverLost } from '#core/init/takeover-state.mjs';
import { runSync } from '#core/init/sync.mjs';
import { installedApprovals } from '#core/takeover/approvals-disk.mjs';
import { loadModelEol } from '#core/models/eol.mjs';

export const WORKFLOWS_DIR = '.github/workflows';
const MAX_WORKFLOWS = 200;

const MAX_REASONS = 5;
/** The reason on one line. T45j (#1179): the settings have one problem on each line under a heading; without them a person only read "invalid", not what to repair. */
function reasonOf(e) {
  const [head, ...more] = String(e?.message ?? e).split('\n').map((l) => l.trim()).filter(Boolean);
  if (!head?.endsWith(':')) return head ?? '';
  return `${head} ${more.slice(0, MAX_REASONS).join('; ')}${more.length > MAX_REASONS ? ` (+${more.length - MAX_REASONS})` : ''}`.trim();
}
const attempt = (fn) => { try { return { value: fn(), error: null }; } catch (e) { return { value: null, error: reasonOf(e) }; } };

/** `{ 'name.yml': text }` of the regular files with a YAML name in `dir` (symlinks and directories are skipped, the count is capped). */
export function readWorkflowDir(dir) {
  const out = {};
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir).filter((x) => /\.ya?ml$/.test(x)).sort().slice(0, MAX_WORKFLOWS)) {
    const st = lstatSync(join(dir, n));
    if (st.isFile()) out[n] = readFileSync(join(dir, n), 'utf8');
  }
  return out;
}

/**
 * @param {string} dir project directory
 * @param {{ ref?: string }} [o]
 * @returns the facts; every part that could not be read is `null` with the reason in `errors` (a check turns that into a finding, never into a pass)
 */
export function collectFacts(dir, { ref, now = new Date() } = {}) {
  const root = realRoot(dir);
  const errors = {};
  const take = (key, fn) => { const r = attempt(fn); if (r.error) errors[key] = r.error; return r.value; };
  const config = take('config', () => loadProjectConfig(root)); // a missing file is an error of its own: "teamwain.config.json not found"
  const rtPath = config?.files?.releaseTrain;
  const releaseTrain = config && rtPath && stateOf(root, rtPath) === 'file' ? take('releaseTrain', () => loadProjectFile('releaseTrain', root)) : null;
  const optionalFile = (key) => (config?.files?.[key] && stateOf(root, config.files[key]) === 'file' ? take(key, () => loadProjectFile(key, root)) : null);
  const vars = take('vars', () => loadVars(root)) ?? {};
  const manifest = take('manifest', () => loadManifest(root));
  const teamwainDir = typeof vars.teamwainDir === 'string' ? vars.teamwainDir : null;
  const teamwainWorkflows = teamwainDir && isAbsolute(teamwainDir) ? take('teamwainWorkflows', () => readWorkflowDir(join(teamwainDir, WORKFLOWS_DIR))) ?? {} : {};
  const workflows = take('workflows', () => readWorkflowDir(join(root, WORKFLOWS_DIR))) ?? {};
  const sync = config ? take('sync', () => runSync({ dir: root, check: true, ref, lang: 'en' })) : null;
  const dependabot = take('dependabot', () => (stateOf(root, '.github/dependabot.yml') === 'file' ? readText(root, '.github/dependabot.yml') : null)); // T74a: text of the file, null = missing
  return {
    takeoverLost: attempt(() => takeoverLost(root)).value === 'lost', root, dependabot, config, releaseTrain, vars, manifest, workflows, teamwainDir, teamwainWorkflows, errors, sync,
    now, dispatch: optionalFile('dispatch'), dispatchSource: config?.files?.dispatch && stateOf(root, config.files.dispatch) === 'file' ? take('dispatchSource', () => readDispatchSource(root, config)) : null, // T94m: as written, before the older notations are converted
    modelEol: take('modelEol', () => loadModelEol()), secretRotation: optionalFile('secretRotation'), selfCheck: optionalFile('selfCheck'), publicEndpoints: optionalFile('publicEndpoints'), semgrep: optionalFile('semgrep'),
    approvals: config?.takeover ? take('approvals', () => installedApprovals(root, config)) : null, // T94q: only in a taken-over project
    insideRoot: teamwainDir ? (!isAbsolute(teamwainDir) || (resolve(teamwainDir) + '/').startsWith(`${root}/`)) : false,
  };
}
