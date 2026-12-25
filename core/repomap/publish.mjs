// core/repomap/publish.mjs — T88d (#823): the second step of `actions/repomap`: the fresh map goes to its own branch, never to the default one (it may be locked).
// It lives in the action, not in the caller `repomap.yml`: callers are frozen inside a major part (#688), a moved version pin brings only the action. The caller commits what `git status`
// shows, so the action puts the committed state of the file back and the caller has nothing to push. A project whose roles read the map only from the default branch is left as it was.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAP_BRANCH, MAP_PATH } from './build.mjs';

/** The role files of a project (where the sessions are told what to read). */
export const ROLES_DIR = '.claude/routines';
const BOT = Object.freeze(['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com']);

/** The role files that read the map: `current` from its own branch, `old` only from the default branch. */
export function mapReaders(root) {
  const dir = join(root, ROLES_DIR);
  const out = { current: [], old: [] };
  for (const f of existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.md')).sort() : []) {
    const text = readFileSync(join(dir, f), 'utf8');
    if (text.includes(MAP_BRANCH)) out.current.push(posix.join(ROLES_DIR, f));
    else if (text.includes(MAP_PATH)) out.old.push(posix.join(ROLES_DIR, f));
  }
  return out;
}

/** Every role that reads the map reads it from the branch. One old role is enough to keep the old way: its map would go stale. */
export const readsFromBranch = (root) => { const r = mapReaders(root); return r.current.length > 0 && r.old.length === 0; };

/**
 * Writes `.teamwain/map.md` of the working copy to MAP_BRANCH (that one file only, a commit only when it differs) and puts the committed state of the file back.
 * @returns {{ status: 'default-branch'|'current'|'written'|'refused' }}
 */
export function publishMap(root) {
  if (!readsFromBranch(root)) return { status: 'default-branch' };
  const git = (args, input) => execFileSync('git', args, { cwd: root, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  const has = (...args) => { try { git(args); return true; } catch { return false; } };
  const tree = (mode, type, sha, name) => git(['mktree'], `${mode} ${type} ${sha}\t${name}\n`);
  const [dir, file] = MAP_PATH.split('/');
  const wanted = tree('040000', 'tree', tree('100644', 'blob', git(['hash-object', '-w', MAP_PATH]), file), dir);
  // a failed read of an existing branch gives a commit without a parent: the push below is then refused, never forced
  const parent = has('fetch', '-q', '--depth=1', 'origin', `refs/heads/${MAP_BRANCH}`) ? git(['rev-parse', 'FETCH_HEAD']) : '';
  let status = 'current';
  if (!parent || git(['rev-parse', `${parent}^{tree}`]) !== wanted) {
    const commit = git([...BOT, 'commit-tree', wanted, ...(parent ? ['-p', parent] : []), '-m', 'chore: repo map (generated)']);
    status = has('push', '-q', 'origin', `${commit}:refs/heads/${MAP_BRANCH}`) ? 'written' : 'refused';
  }
  if (has('cat-file', '-e', `HEAD:${MAP_PATH}`)) git(['checkout', '-q', 'HEAD', '--', MAP_PATH]);
  else rmSync(join(root, MAP_PATH), { force: true });
  return { status };
}

const LINES = Object.freeze({
  'default-branch': `the roles of this project read ${MAP_PATH} from the default branch: the calling workflow commits it there`,
  current: `the map in the branch ${MAP_BRANCH} is current`,
  written: `the map was written to the branch ${MAP_BRANCH}`,
  refused: `::warning::the push of the map to the branch ${MAP_BRANCH} was refused; the next push tries again`,
});

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(LINES[publishMap(process.argv[2] ?? process.cwd()).status]);
