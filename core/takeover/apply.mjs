// core/takeover/apply.mjs — T94k (#966): writes into the project folder exactly the files `takeover plan` shows. No git, no GitHub, no process. Only new files: nothing that is here is changed, and when one
// of them cannot be written, the ones already written go away again. Everything is off (`takeover.parts: []`), only the comparison of closed pull requests runs once the change is in the main branch.
import { mkdirSync, readFileSync, readdirSync, rmdirSync } from 'node:fs';
import { CONFIG_FILE, parseProjectConfig } from '#core/config/index.mjs';
import { assertNoSymlink, realRoot, removeSafe, stateOf, targetOf, writeSafe } from '#core/init/fs-safe.mjs';
import { defaultRef } from '#core/init/init.mjs';
import { MANIFEST_FILE, entryOf, manifestText } from '#core/init/manifest.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { VARS_FILE, loadManifest } from '#core/init/project.mjs';
import { STARTER_FILES } from '#core/init/starter.mjs';
import { defaultTeamwainDir } from '#core/init/teamwain-dir.mjs';
import { globToRegExp } from '#core/merge/conflict-allowlist.mjs';
import { parseTag } from '#core/update/version.mjs';
import { inspectFolder, openProject } from './disk.mjs';
import { ignoredOf } from './ignored.mjs';
import { otherOwners } from './owners.mjs';
import { TEST } from './own-merging.mjs';
import { planFolder } from './plan-disk.mjs';
import { WITH_RULES, rulesOf } from './rules.mjs';

/** An exact version or a commit: a moving tag or a branch would change what runs in the project without a change in it. */
export const isExactRef = (ref) => parseTag(ref) !== null || /^[0-9a-f]{40}$/.test(ref);
const json = (data) => `${JSON.stringify(data, null, 2)}\n`;

/** Texts of the files the plan adds, in its order. Throws when one of them cannot be made: then nothing is written. */
function textsOf({ plan, ref, rules, emptyFolders }) {
  const config = parseProjectConfig(structuredClone(plan.config));
  const vars = { teamwainDir: defaultTeamwainDir() };
  const rendered = buildPlan(config, { vars, ref });
  if (rendered.errors.length) throw new Error(rendered.errors.join('; '));
  const made = new Map(rendered.files.map((f) => [f.path, f]));
  const files = plan.add.filter((f) => f.path !== MANIFEST_FILE).map(({ path, why }) => {
    if (path === CONFIG_FILE) return { path, why, text: json(plan.config) };
    if (path === VARS_FILE) return { path, why, text: json({ schemaVersion: 1, vars }) };
    const f = made.get(path);
    if (!f) throw new Error(`${path} is in the plan, but Teamwain does not make it`);
    const withRules = WITH_RULES[STARTER_FILES.find((s) => config.files[s.key] === path)?.key];
    return { path, why, mode: f.mode, text: withRules ? json(withRules(JSON.parse(f.text), rules)) : f.text };
  });
  // `sync` follows the files in `files` of the manifest. The settings and the data belong to the project from now on: a newer blank template must never replace the rules in them.
  const own = (f) => ['config', 'vars', 'data'].includes(f.why);
  const entries = (list) => Object.fromEntries(list.map((f) => [f.path, entryOf(f.text, true)]));
  return [...files, { path: MANIFEST_FILE, why: 'manifest', text: manifestText(ref, entries(files.filter((f) => !own(f))), [], entries(files.filter(own)), true, emptyFolders(plan.add.map((f) => f.path))) }];
}

const NO_REPORT = Object.freeze({ workflows: [], deployments: [], data: [] });
/** Our new files that the project's own list of sensitive paths would let through as ordinary ones: a person has to add them there. */
function uncoveredBy({ read, rules }, added) {
  return rules.used.filter((path) => /(?:^|\/)(?:risk\.json|CODEOWNERS)$/i.test(path)).flatMap((path) => {
    const patterns = rulesOf({ files: [path], read, report: NO_REPORT }).b.paths.map((g) => globToRegExp(g, { ignoreCase: true }));
    const files = added.filter((f) => !patterns.some((re) => re.test(f)));
    return files.length ? [{ path, files }] : [];
  });
}

const LISTS = /\b(?:readdir|readdirSync|readDir|glob|globSync|globby|listdir|scandir|rglob|walk|iterdir|ls-files|Dir\.(?:glob|entries))\b/;
const quoted = (text, word) => ['"', "'", '`'].some((q) => text.includes(`${q}${word}${q}`));
/** Tests of the project that list a folder we add a file to. By reading only: which of them would really fail shows their run. */
function touchyTests({ files, read }, added) {
  const folders = [...new Set(added.filter((f) => f.includes('/')).map((f) => f.split('/').slice(0, -1)))];
  const listing = (text, [folder]) => text.split('\n').some((line) => LISTS.test(line) && (quoted(line, folder) || line.includes(`${folder}/`))); // a short name says little, so it has to stand where the folder is listed
  const names = (text) => folders.some((parts) => (parts.length > 1 ? text.includes(parts.join('/')) || parts.every((part) => quoted(text, part)) : listing(text, parts)));
  return files.filter((f) => TEST.test(f)).filter((f) => { const text = read(f); return text !== undefined && LISTS.test(text) && names(text); });
}

const SETTINGS = Object.freeze(['repo', 'defaultBranch', 'timezone', 'approver', 'commands']);
/** Names Teamwain cannot do without, in lower case. */
const NEEDED = Object.freeze([CONFIG_FILE, VARS_FILE, MANIFEST_FILE].map((path) => path.toLowerCase()));
/** An earlier run was interrupted (the manifest is written first), or files of the takeover were deleted: the list knows files that are not here. */
function isInterrupted(root) {
  try {
    const m = loadManifest(root);
    return m.takenOver && Object.keys({ ...m.files, ...m.extras }).some((path) => stateOf(root, path) === 'missing');
  } catch { return false; } // the plan names what is in the way
}
/** Why nothing can be written, or null. `checkedSecrets` = a person looked at the places that look like a key. */
function refusalOf(plan, checkedSecrets) {
  if (plan.state !== 'ready') return { code: plan.state };
  const blockers = plan.blockers.filter((b) => b.level === 'stop' && !(checkedSecrets && b.code === 'secrets'));
  if (blockers.length) return { code: 'blocked', blockers };
  const paths = plan.conflicts.filter((c) => c.way === 'question' && NEEDED.includes(c.path.toLowerCase())).map((c) => c.path);
  if (paths.length) return { code: 'taken', paths };
  return plan.configComplete ? null : { code: 'questions', questions: plan.questions.filter((q) => SETTINGS.includes(q.code)) };
}

const parentsOf = (path) => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'));
const foldersOf = (paths) => [...new Set(paths.flatMap(parentsOf))];
const isEmpty = (root, folder) => { try { return !readdirSync(targetOf(root, folder).abs).length; } catch { return false; } };

/**
 * Reads the project, writes nothing.
 * @param {{ answers?: object, ref?: string, checkedSecrets?: boolean }} o `answers` checked by `answersProblems`, `ref` by `isExactRef`
 * @returns {{ refusal: { code: string, blockers?: object[], questions?: object[], paths?: string[] } } | { ref: string, files: { path: string, why: string, text: string, mode?: number }[], approver: object, owners: { path: string, patterns: string[] }[], compare: boolean, conflicts: object[], used: string[], unread: string[], left: { path: string, keys: string[] }[], blank: string[], ignored: string[], uncovered: { path: string, files: string[] }[], tests: string[] }}
 *   `approver` = the fact of the plan about who approves and from where, `owners` = places with other owners today, `compare` = will the comparison run, `conflicts` of the plan, `used` / `unread` / `left` of `rulesOf`, `blank` = more data files of today whose content is not carried over,
 *   `ignored` = our files git would leave out, `uncovered` = own lists of sensitive paths and our files missing in them, `tests` = tests that may notice the new files
 */
export function applyPlan(dir, { answers = {}, ref = defaultRef(), checkedSecrets = false } = {}) {
  const root = realRoot(dir);
  if (isInterrupted(root)) return { refusal: { code: 'interrupted' } };
  const plan = planFolder(root, answers);
  const refusal = refusalOf(plan, checkedSecrets);
  if (refusal) return { refusal };
  const project = openProject(root);
  const rules = rulesOf({ ...project, report: inspectFolder(root) });
  const files = textsOf({ plan, ref, rules, emptyFolders: (paths) => foldersOf(paths).filter((folder) => isEmpty(root, folder)) });
  const added = files.map((f) => f.path);
  const taken = plan.conflicts.filter((c) => c.way === 'beside').map((c) => c.path);
  const named = [...rules.used, ...rules.unread, ...rules.left.map((l) => l.path)];
  return {
    ref, files,
    approver: plan.facts.find((f) => f.key === 'trust.actors'), owners: otherOwners(project, plan.config.trust.actors), compare: plan.config.takeover.compare === 'on', conflicts: plan.conflicts,
    used: rules.used, unread: rules.unread, left: rules.left, blank: taken.filter((path) => !named.includes(path)),
    ignored: ignoredOf({ read: project.read, paths: added }), uncovered: uncoveredBy({ ...project, rules }, added), tests: touchyTests(project, added),
  };
}

/** Makes the folders above `path` one by one and puts the ones that were not here into `made`. */
function makeFolders(root, path, made) {
  for (const folder of parentsOf(path)) {
    assertNoSymlink(root, folder);
    try { mkdirSync(targetOf(root, folder).abs); made.push(folder); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}

/** Takes one file back; false = it is still here: it cannot be deleted, or its content is not what we wrote (the last one may be written only partly), so it may be somebody's. */
function takeBack(root, { path, text }) {
  try {
    if (stateOf(root, path) === 'missing') return true;
    const now = readFileSync(targetOf(root, path).abs);
    if (!Buffer.from(text ?? '').subarray(0, now.length).equals(now)) return false;
    removeSafe(root, path, { keepFolder: true });
    return true;
  } catch { return false; }
}

/**
 * Writes the files of `applyPlan`, the manifest first: when the computer is switched off in the middle, `takeover remove` knows what to delete. Throws when one cannot be written; what this run wrote goes away again,
 * nothing else. `error.left` = files of this run that could not be taken back (the manifest then stays with them).
 */
export function writeTakeover(dir, files) {
  const root = realRoot(dir);
  const taken = files.filter((f) => stateOf(root, f.path) !== 'missing').map((f) => f.path);
  if (taken.length) throw new Error(`already here: ${taken.join(', ')}`);
  const isManifest = (f) => f.path === MANIFEST_FILE;
  const created = []; const folders = [];
  try {
    for (const f of [...files.filter(isManifest), ...files.filter((x) => !isManifest(x))]) {
      makeFolders(root, f.path, folders);
      writeSafe(root, f.path, f.text, { mode: f.mode, onCreate: () => created.push(f) });
    }
  } catch (e) {
    const left = created.filter((f) => !isManifest(f)).reverse().filter((f) => !takeBack(root, f));
    if (!left.length) left.push(...created.filter(isManifest).filter((f) => !takeBack(root, f)));
    for (const folder of folders.reverse()) { try { rmdirSync(targetOf(root, folder).abs); } catch { /* somebody has a file in it, or it is gone */ } }
    throw Object.assign(e, { left: left.map((f) => f.path) });
  }
}
