// scripts/e2e/live/push.mjs - T22a (#420): puts a rendered project into the scratch repository through the Git Data API (no `git push`: the token never becomes a command argument).
// One orphan commit per profile and run on the branch `e2e/<profile>-<run id>`; the same commit moves the default branch, because the profile gate of the workflows reads the config from it.
import { BRANCH_PREFIX, E2E_DEFAULT_BRANCH } from './constants.mjs';

const enc = encodeURIComponent;
const refPath = (branch) => branch.split('/').map(enc).join('/');
const isUtf8 = (buf) => { try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return true; } catch { return false; } };

/** The Git Data API refuses an EMPTY repository: one commit on the default branch through the contents API makes it usable. Idempotent. */
export async function ensureInitialized(api, repo) {
  const ref = await api.request('GET', `/repos/${repo}/git/ref/heads/${E2E_DEFAULT_BRANCH}`, undefined, { allow: [404, 409] });
  if (ref.status === 200) return false;
  await api.request('PUT', `/repos/${repo}/contents/.e2e-keep`, { message: 'e2e: initial commit', content: Buffer.from('tovarna-e2e scratch repository\n').toString('base64'), branch: E2E_DEFAULT_BRANCH });
  return true;
}

/** Tree entries of the files; a file that is not UTF-8 text goes through a blob (base64). @param {Map<string, { data: Buffer, mode: number }>} files */
async function treeEntries(api, repo, files) {
  const out = [];
  for (const [path, f] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    const mode = f.mode & 0o111 ? '100755' : '100644';
    if (isUtf8(f.data)) { out.push({ path, mode, type: 'blob', content: Buffer.from(f.data).toString('utf8') }); continue; }
    const blob = await api.request('POST', `/repos/${repo}/git/blobs`, { content: Buffer.from(f.data).toString('base64'), encoding: 'base64' });
    out.push({ path, mode, type: 'blob', sha: blob.data.sha });
  }
  return out;
}

/**
 * @param {{ request: Function }} api
 * @param {{ repo: string, branch: string, files: Map<string, { data: Buffer, mode: number }>, message: string, moveDefault?: boolean }} o
 * @returns {Promise<string>} the commit sha
 */
export async function pushProject(api, { repo, branch, files, message, moveDefault = true }) {
  if (!branch.startsWith(BRANCH_PREFIX)) throw new Error(`refusing to write a branch outside ${BRANCH_PREFIX}: ${branch}`);
  if (!files.size) throw new Error('nothing to push: the rendered project has no files');
  await ensureInitialized(api, repo);
  const tree = await api.request('POST', `/repos/${repo}/git/trees`, { tree: await treeEntries(api, repo, files) });
  const commit = await api.request('POST', `/repos/${repo}/git/commits`, { message, tree: tree.data.sha, parents: [] });
  const sha = commit.data.sha;
  await api.request('POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha });
  if (moveDefault) await api.request('PATCH', `/repos/${repo}/git/refs/heads/${refPath(E2E_DEFAULT_BRANCH)}`, { sha, force: true });
  return sha;
}

/** Repository variable: update, or create when it is not there yet. */
export async function setVariable(api, repo, name, value) {
  const r = await api.request('PATCH', `/repos/${repo}/actions/variables/${enc(name)}`, { name, value }, { allow: [404] });
  if (r.status === 404) await api.request('POST', `/repos/${repo}/actions/variables`, { name, value });
}

/** Repository variable removed (a real beginner has none: the gate then reads the config). Not there = fine. */
export async function clearVariable(api, repo, name) {
  await api.request('DELETE', `/repos/${repo}/actions/variables/${enc(name)}`, undefined, { allow: [404] });
}
