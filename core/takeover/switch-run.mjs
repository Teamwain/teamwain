// core/takeover/switch-run.mjs — T94l (#967): `takeover switch` and `takeover back` from the folder of the project and GitHub to one result (words: switch-report.mjs). Without `yes` it only reads.
import { readFileSync } from 'node:fs';
import { CONFIG_FILE, loadProjectConfig } from '#core/config/index.mjs';
import { PART_SWITCHES } from '#core/config/takeover.mjs';
import { stateOf, targetOf } from '#core/init/fs-safe.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { pendingOriginals } from '#core/init/originals.mjs';
import { loadManifest } from '#core/init/project.mjs';
import { installedApprovals } from './approvals-disk.mjs';
import { openProject } from './disk.mjs';
import { SCRIPT, TEST } from './own-merging.mjs';
import { NEVER_TWICE, WORKFLOWS_DIR, findAutomation } from './switch-find.mjs';
import { busyOf, goBack, goOver, readNow } from './switch-online.mjs';
import { COMPARED, backFiles, isActive, isLive, isOn, localProblems, recordOf, recorded, switchPlan } from './switch.mjs';

/** The bytes of a file of the project; null = it is not there, or it is a link. */
const bytesOf = (root) => (path) => { try { return stateOf(root, path) === 'file' ? readFileSync(targetOf(root, path).abs) : null; } catch { return null; } };

function readProject(root, part) {
  const project = openProject(root);
  const manifest = loadManifest(root);
  const found = findAutomation(project, manifest, part);
  const originals = pendingOriginals(root);
  return { project, manifest, config: loadProjectConfig(root), found: { ...found, replaced: found.ours.filter((f) => Object.hasOwn(originals, WORKFLOWS_DIR + f)) } };
}

/** What `takeover compare` says about the part: null = there is nothing to compare it with. */
async function comparedProblem(part, compare) {
  if (!COMPARED[part]) return { code: 'noComparison', items: [] };
  const report = await compare();
  const waiting = COMPARED[part].filter((name) => !report.parts?.find((p) => p.part === name)?.ready);
  return waiting.length || !report.complete ? { code: 'notCompared', items: waiting } : null;
}

/**
 * @param {{ root: string, part: string, old?: string[], keep?: string[], notCompared?: boolean, yes?: boolean, gh: object, compare: () => Promise<object>, tools: { sleep: (ms: number) => Promise<void>, redact: (e: unknown) => string, wait?: { rounds: number, ms: number } } }} o `compare` of replay.mjs
 * @returns {Promise<{ direction: 'switch', part: string, state: 'refused'|'already'|'ready'|'done'|'failed', problems: object[], ours: string[], off: string[], confirmed: boolean, outcome?: object }>}
 */
export async function switchOver({ root, part, old = [], keep = [], notCompared = false, yes = false, gh, compare, tools }) {
  const { project, manifest, config, found } = readProject(root, part);
  const base = { direction: 'switch', part, ours: found.ours, off: [], confirmed: notCompared };
  const approvals = NEVER_TWICE.includes(part) ? installedApprovals(root, config) : { blockers: [], unlocked: [] };
  const local = localProblems({ part, config, manifest, found, blockers: approvals.blockers });
  if (approvals.unlocked.length) local.push({ code: 'unlocked', items: approvals.unlocked });
  if (local.length) return { ...base, state: 'refused', problems: local };
  const branch = config.project.defaultBranch;
  const paths = [CONFIG_FILE, MANIFEST_FILE, config.takeover.approvals, ...Object.values(config.files ?? {}).filter((p) => typeof p === 'string' && project.files.includes(p)), ...project.files.filter((f) => f.startsWith(WORKFLOWS_DIR) || (SCRIPT.test(f) && !TEST.test(f)))].filter(Boolean);
  const now = await readNow(gh, { part, branch, paths, bytesOf: bytesOf(root) });
  if (now.branch !== branch) return { ...base, state: 'refused', problems: [{ code: 'branch', items: [now.branch] }] };
  const { problems, off, watch } = switchPlan({ part, found, now, old, keep });
  if (!problems.length) {
    const busy = await busyOf(gh, watch);
    if (busy.length) problems.push({ code: 'busy', items: busy });
  }
  if (!problems.length && !off.length && PART_SWITCHES[part] && isLive({ part, found, now })) return { ...base, state: 'already', problems };
  if (!problems.length && !notCompared) { const p = await comparedProblem(part, compare); if (p) problems.push(p); } // hundreds of reads, so the last one
  if (problems.length) return { ...base, off, state: 'refused', problems };
  if (!yes) return { ...base, off, state: 'ready', problems };
  const ran = PART_SWITCHES[part] ? [] : found.ours.filter((f) => isActive(now.states.get(f)));
  const outcome = await goOver(gh, { part, ours: found.ours, off, watch, ran, before: recorded(now.variables[recordOf(part)]) ?? [] }, tools);
  return { ...base, off, state: outcome.done ? 'done' : 'failed', problems, outcome };
}

/**
 * The way back asks no questions about the comparison or the folder: it only has to know what to switch on.
 * @returns {Promise<{ direction: 'back', part: string, state: 'refused'|'ready'|'done'|'failed', problems: object[], ours: string[], files: string[], deployStays: boolean, mergeStays: boolean, outcome?: object }>}
 */
export async function switchBack({ root, part, old = [], yes = false, gh, tools }) {
  const found = findAutomation(openProject(root), loadManifest(root), part);
  const now = await readNow(gh, { part });
  const files = backFiles({ part, now, old });
  const base = { direction: 'back', part, ours: found.ours, files, deployStays: false, mergeStays: false };
  const wrong = old.filter((f) => !now.states.has(f) || found.ours.includes(f)); // a recorded one that is gone must not keep ours running: the result names it
  if (wrong.length) return { ...base, state: 'refused', problems: [{ code: 'noSuchFile', items: wrong }] };
  if (part === 'checks') base.mergeStays = isOn(now.variables[PART_SWITCHES.merge]);
  if (part === 'merge') base.deployStays = isOn(now.variables[PART_SWITCHES.deploy]);
  if (!yes) return { ...base, state: 'ready', problems: [] };
  const outcome = await goBack(gh, { part, ours: found.ours, files }, tools);
  return { ...base, state: outcome.done ? 'done' : 'failed', problems: [], outcome };
}
