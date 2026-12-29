// core/takeover/plan-disk.mjs — T94f1 (#920): the disk side of the takeover plan: reads the project folder, never writes, never starts a process. The plan itself is core/takeover/plan.mjs.
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { validTimezone } from '#core/dispatch/ai-mode.mjs';
import { packageOptionsProblem } from '#core/init/init.mjs';
import { readText, realRoot, stateOf, targetOf } from '#core/init/fs-safe.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { COMMAND_KEYS } from '#core/init/node-project.mjs';
import { VARS_FILE, loadManifest, loadVars } from '#core/init/project.mjs';
import { adoptPlan } from '#core/setup/adopt.mjs';
import { normalizeAnswers } from '#core/setup/answers.mjs';
import { detectState } from '#core/setup/detect.mjs';
import { inspectFolder, openProject, readInside } from './disk.mjs';
import { adoptAnswers, takeoverPlan } from './plan.mjs';
import { approversOf } from './owners.mjs';

const ANSWERS = Object.freeze(['repo', 'owner', 'defaultBranch', 'timezone', 'language', 'commands']);
const BRANCH = /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,199}$/;
const GITHUB_URL = /^(?:https:\/\/(?:[^@/\s]*@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Problems of the answers (empty = fine). The rules for repo, owner and language are the ones of `teamwain setup`. */
export function answersProblems(answers) {
  if (!isObject(answers)) return ['the answers must be an object'];
  const { repo, owner, language, defaultBranch, timezone, commands } = answers;
  const errors = Object.keys(answers).filter((k) => !ANSWERS.includes(k)).map((k) => `unknown answer: ${k}`);
  errors.push(...['repo', 'owner', 'language', 'defaultBranch', 'timezone'].filter((k) => answers[k] !== undefined && typeof answers[k] !== 'string').map((k) => `${k} must be a text`));
  if (errors.length) return errors;
  errors.push(...normalizeAnswers({ repo, owner, projectLanguage: language }, { lenient: true }).errors);
  if (defaultBranch !== undefined && !BRANCH.test(defaultBranch)) errors.push('defaultBranch must be a name of a branch');
  if (timezone !== undefined && !validTimezone(timezone)) errors.push('timezone must be a time zone name (e.g. "Europe/Prague")');
  if (commands !== undefined) {
    const problem = isObject(commands) ? packageOptionsProblem({ packageJson: 'own', commands: { ...Object.fromEntries(COMMAND_KEYS.map((k) => [k, 'x'])), ...commands } }) : 'commands must be an object';
    if (problem) errors.push(problem);
    else if (Object.values(commands).some((c) => /[\p{Cc}\p{Cf}\u2028\u2029]|\$\{\{/u.test(c))) errors.push('commands: one line each, without ${{ }} and invisible characters'); // they end up in workflow files; a direction character shows a person another command than the one that runs
  }
  return errors;
}

/** Repository and default branch from the files of git, as text (git itself is not started). A remote outside GitHub or an odd shape = unknown. The address may hold a password, so only `owner/name` leaves this function. */
export function gitFacts(root) {
  const facts = {};
  let origin = false;
  for (const line of (readInside(root, '.git/config') ?? '').split(/\r?\n/).map((l) => l.trim())) {
    if (line.startsWith('[')) origin = line === '[remote "origin"]';
    const url = origin && /^url\s*=\s*(\S+)$/.exec(line)?.[1];
    const repo = url && GITHUB_URL.exec(url.replace(/\/$/, '').replace(/\.git$/, ''))?.[1];
    if (repo) facts.repo = repo;
  }
  const branch = /^ref: refs\/remotes\/origin\/(\S+)$/.exec((readInside(root, '.git/refs/remotes/origin/HEAD') ?? '').trim())?.[1];
  if (branch && BRANCH.test(branch)) facts.defaultBranch = branch;
  return facts;
}

const fails = (read) => { try { read(); return false; } catch { return true; } };
const isFile = (root, rel) => { try { return stateOf(root, rel) === 'file'; } catch { return false; } };

/** The part of `rel` that really stands in the way: for `deploy/risk.json` below a linked `deploy` it is `deploy`. */
function firstInTheWay(root, rel) {
  const parts = rel.split('/');
  const isFolder = (path) => { try { return lstatSync(join(root, path)).isDirectory(); } catch { return false; } };
  return parts.map((_, i) => parts.slice(0, i + 1).join('/')).find((path) => !isFolder(path)) ?? rel;
}

/** The file `adoptPlan` stopped at, or undefined when its error does not tell. */
function culpritOf(root, error) {
  const inTheWay = /^(?:.* cannot be read \()?(?:symlink on the path|not a regular file|path resolves outside the project): (.+?)\)?$/.exec(error)?.[1]; // the settings and the manifest wrap the reason in "cannot be read (…)"
  if (inTheWay) return firstInTheWay(root, inTheWay);
  const damaged = [[CONFIG_FILE, () => JSON.parse(readText(root, CONFIG_FILE))], [MANIFEST_FILE, () => loadManifest(root)], [VARS_FILE, () => loadVars(root)]].find(([file, read]) => isFile(root, file) && fails(read));
  if (damaged) return damaged[0];
  const blamed = error.includes(CONFIG_FILE) ? CONFIG_FILE : error.startsWith('missing template variable') ? VARS_FILE : undefined;
  return blamed && isFile(root, blamed) ? blamed : undefined;
}

/** `adoptPlan` without the text of its error: it can quote a file of the project. Only the path of the file it stopped at is kept. */
function adoptionOf(root, a) {
  const adoption = adoptPlan({ root, a });
  return adoption.error ? { error: true, path: culpritOf(root, adoption.error) } : adoption;
}

const fold = (name) => name.normalize('NFC').toLowerCase();
const kindOf = (entry) => (entry.isFile() ? 'file' : entry.isSymbolicLink() ? 'link' : 'folder');

/**
 * What has the name already. Letter case does not matter in any part of the path: on a Mac and on Windows `Deploy/Risk.json` and `deploy/risk.json` are one file.
 * @returns {{ occupant: (rel: string) => { path: string, is: 'file'|'link'|'folder'|'parent', also?: string[] } | undefined, misnamed: (rel: string) => string[] }}
 *   `path` = the real name in the project, `also` = more files of that name in other letters; `parent` = it stands where a folder has to be (a file, a link, a folder that cannot be read)
 *   `misnamed` = folders that differ from the folder of `rel` only in letter case while the right one does not exist
 */
export function occupantsOf(root) {
  const lists = new Map();
  const list = (folder) => {
    if (!lists.has(folder)) { try { lists.set(folder, readdirSync(folder ? targetOf(root, folder).abs : root, { withFileTypes: true })); } catch { lists.set(folder, null); } }
    return lists.get(folder);
  };
  const occupant = (rel) => {
    const parts = rel.split('/');
    let found = [{ path: '', is: 'folder' }];
    for (const [i, part] of parts.entries()) {
      const next = [];
      for (const folder of found) {
        const entries = list(folder.path);
        if (!entries) return { path: folder.path || '.', is: 'parent' };
        for (const e of entries) if (fold(e.name) === fold(part)) next.push({ path: folder.path ? `${folder.path}/${e.name}` : e.name, is: kindOf(e) });
      }
      if (i === parts.length - 1) {
        const first = next.find((f) => f.path === rel) ?? next[0];
        return first && { ...first, also: next.filter((f) => f !== first && f.is === 'file').map((f) => f.path) };
      }
      const inTheWay = next.find((f) => f.is !== 'folder');
      if (inTheWay) return { path: inTheWay.path, is: 'parent' };
      found = next;
    }
    return undefined;
  };
  const misnamed = (rel) => {
    const parts = rel.split('/').slice(0, -1);
    let found = [''];
    let wrong = [];
    for (const [i, part] of parts.entries()) {
      found = found.flatMap((folder) => (list(folder) ?? []).filter((e) => e.isDirectory() && fold(e.name) === fold(part)).map((e) => (folder ? `${folder}/${e.name}` : e.name)));
      if (!found.length) break;
      wrong = found.includes(parts.slice(0, i + 1).join('/')) ? [] : found;
    }
    return wrong;
  };
  return { occupant, misnamed };
}

/** A link in the place of our own files is no installation (`detectState` throws on it). */
const isInstalled = (root) => { try { return detectState(root).state === 'installed'; } catch { return false; } };

/** The plan for the folder `dir`. Throws only when it is not a folder. `answers` checked by `answersProblems`; `inspected` = the result of `inspectFolder` for the same folder, when the caller has it. */
export function planFolder(dir, answers = {}, inspected) {
  const root = realRoot(dir);
  if (isInstalled(root)) return takeoverPlan({ installed: true });
  const report = inspected ?? inspectFolder(root);
  const git = gitFacts(root);
  return takeoverPlan({ report, git, answers, approvers: approversOf(openProject(root)), adoption: adoptionOf(root, adoptAnswers({ report, git, answers })), ...occupantsOf(root) });
}
