// core/setup/setup-git.mjs - what the step "files" asks git (review of #1620): which files of the installation are changed or saved here, and is it on GitHub.
// It only reads; the one thing it changes is our memory of what GitHub has (`refs/remotes/origin/*`). What git does not answer is `null` = it cannot be told, never "nothing".
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { readText } from '#core/init/fs-safe.mjs';
import { MANIFEST_FILE, matchesLater, matchesRecorded, matchesSettings, parseManifest } from '#core/init/manifest.mjs';
import { VARS_FILE } from '#core/init/project.mjs';

/** The answers and what the setup made of them: these change with every other answer. */
const ANSWER_FILES = Object.freeze([CONFIG_FILE, VARS_FILE, MANIFEST_FILE]);
const UNFINISHED = Object.freeze(['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']);
const words = (text) => String(text).split(/[\0\n]/).filter(Boolean);
export const refOf = (branch) => `refs/remotes/origin/${branch}`;
/** From the branch of GitHub to our memory of it: works in a copy of one branch too. */
export const fetchSpec = (branch) => `+refs/heads/${branch}:${refOf(branch)}`;

/** Is a rebase or a merge in progress? */
export function isUnfinished(exec, root) {
  const r = exec('git', ['rev-parse', ...UNFINISHED.flatMap((x) => ['--git-path', x])], { cwd: root });
  return r.status === 0 && words(r.stdout).some((p) => existsSync(resolve(root, p)));
}

export function setupGit(exec, root) {
  const git = (...args) => exec('git', args, { cwd: root });
  const ask = (...args) => { const r = git(...args); return r.status === 0 ? r.stdout : null; };
  const show = (from, file) => (from === null ? readText(root, file) : ask('show', `${from}:${file}`));
  /** The record of what the setup wrote, in a commit or (`null`) on the disk; `{}` = none. */
  const recordOf = (from) => { try { const m = parseManifest(show(from, MANIFEST_FILE)); return { ...m.files, ...m.extras }; } catch { return {}; } };
  /** The texts of files; from a commit all at once, one `git show` for each would take seconds. */
  const textsOf = (from, files) => {
    if (from === null) return Object.fromEntries(files.map((f) => { try { return [f, readText(root, f)]; } catch { return [f, null]; } }));
    const r = exec('git', ['cat-file', '--batch'], { cwd: root, input: files.map((f) => `${from}:${f}\n`).join('') }), all = Buffer.from(r.status === 0 ? r.stdout : ''), out = {};
    let at = 0;
    for (const f of files) {
      const end = all.indexOf('\n', at), size = Number(/ blob (\d+)$/.exec(all.toString('utf8', at, end))?.[1] ?? NaN);
      if (end < 0) break;
      at = end + 1; if (!Number.isNaN(size)) { out[f] = all.toString('utf8', at, at + size); at += size + 1; } // without a size = `missing`
    }
    return out;
  };
  /** The files the setup wrote and nobody has edited since. An edited one (package.json, a role) is the work of the person, no answer. */
  const oursOf = (from, files, record) => { const texts = textsOf(from, files); return files.filter((f) => ANSWER_FILES.includes(f) || (typeof texts[f] === 'string' && (matchesRecorded(record[f], texts[f]) || matchesLater(record[f], texts[f])))); };
  /** The content of files as git names it. */
  const contentOf = (from, files) => {
    if (!files.length) return {};
    if (from === null) { const ids = words(ask('hash-object', '--', ...files) ?? ''); return Object.fromEntries(files.map((f, i) => [f, ids[i]])); }
    return Object.fromEntries((ask('ls-tree', '-r', '-z', from, '--', ...files) ?? '').split('\0').filter(Boolean).map((l) => [l.slice(l.indexOf('\t') + 1), l.split(/[ \t]/)[2]]));
  };
  /** Which of `files` say something else in `there` than in `from` (`null` = the disk). A file both installations wrote the same way was changed by somebody there, so it is not ours to bring back. */
  const otherIn = (from, files, there) => {
    const mine = contentOf(from, files), theirs = contentOf(there, files), [a, b] = [recordOf(from), recordOf(there)];
    return files.filter((f) => !(mine[f] && mine[f] === theirs[f]) && (ANSWER_FILES.includes(f) || !b[f] || !isDeepStrictEqual(a[f], b[f])));
  };
  return {
    git, otherIn,
    current: () => { const name = (ask('rev-parse', '--abbrev-ref', 'HEAD') ?? 'HEAD').trim(); return name === 'HEAD' ? null : name; },
    has: (branch) => git('show-ref', '--verify', '--quiet', `refs/heads/${branch}`).status === 0,
    branches: (prefix) => words(ask('for-each-ref', '--sort=-committerdate', '--format=%(refname)', `refs/heads/${prefix}*`) ?? '').map((r) => r.slice('refs/heads/'.length)),
    /** The branches GitHub has. */
    onGithub: () => { const list = ask('ls-remote', '--heads', 'origin'); return list === null ? null : new Set(words(list).map((l) => l.split('\t')[1].slice('refs/heads/'.length))); },
    fetch: (branches) => git('fetch', 'origin', ...branches.map(fetchSpec)).status === 0,
    /** Asks GitHub for a commit we do not have. */
    bring: (sha) => { if (git('cat-file', '-e', `${sha}^{commit}`).status !== 0) git('fetch', 'origin', `${sha}`); },
    /** How many commits of `from` are not in `there`. */
    ahead: (from, there) => { const n = ask('rev-list', '--count', from, `^${there}`); return n === null ? null : Number(n.trim()); },
    /** Has GitHub a newer installation in `there` than the commit we stand on? */
    isOlder: (there) => !isDeepStrictEqual(contentOf('HEAD', ANSWER_FILES), contentOf(there, ANSWER_FILES)),
    /** Are the settings of `from` just what the setup wrote? Then the same answers make them again. */
    isAsWritten: (from) => { try { return matchesSettings(recordOf(from)[CONFIG_FILE], show(from, CONFIG_FILE)); } catch { return false; } },
    hasSettings: (ref) => Boolean(contentOf(ref, [CONFIG_FILE])[CONFIG_FILE]),
    isClean: () => ask('status', '--porcelain', '--untracked-files=normal') === '',
    /** The files of the installation that are not saved in a commit: what this run wrote (`written`) and what an earlier one left. A deleted one has no text, so it is not ours: that is a decision of the person. Throws when git does not answer. */
    changed: (written) => {
      const record = recordOf(null), r = git('status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', ...new Set([...written, ...ANSWER_FILES, ...Object.keys(record)]));
      if (r.status !== 0) throw new Error(`git status: ${r.stderr}`);
      const found = words(r.stdout), files = found.map((l) => l.slice(3)), ours = oursOf(null, files, record);
      return files.filter((f, i) => found[i].startsWith('??') || written.includes(f) || ours.includes(f));
    },
    /** Files of the installation that `.gitignore` keeps out of every commit. */
    ignored: (written) => words(ask('ls-files', '-o', '-i', '--exclude-standard', '--', ...new Set([...written, ...ANSWER_FILES, ...Object.keys(recordOf(null))])) ?? ''),
    /** The files of the installation that commits of `from` changed, that none of `known` (arguments of `git log`) holds and that say something else in every one of `places`. */
    unsent: (from, known, places) => {
      const record = recordOf(from), log = ask('log', '-z', '--format=', '--name-only', from, '--not', ...known, '--', ...new Set([...ANSWER_FILES, ...Object.keys(record)]));
      if (log === null) return null;
      const files = oursOf(from, [...new Set(words(log))], record), left = places.map((p) => otherIn(from, files, p));
      return left.some((l) => !l.length) ? [] : left[0];
    },
  };
}
