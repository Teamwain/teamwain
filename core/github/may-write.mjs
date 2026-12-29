// core/github/may-write.mjs - T109 (#1167): does this person belong to the project? GitHub's `author_association` is enough in the project of a person. In the project of a company it is not: a membership is hidden
// unless the person makes it public, and then GitHub calls even the owner of the company CONTRIBUTOR (seen on a real company account, 27. 12. 2026); and MEMBER does not say that the person may write here.
// So in a company the right itself is asked for. The token of a job is enough (`metadata: read` is always there). Not proven, or no answer = does not belong.
import { isLogin } from './login.mjs';

export const INSIDE = Object.freeze(['OWNER', 'MEMBER', 'COLLABORATOR']);
const WRITES = Object.freeze(['admin', 'write']); // GitHub says `write` for the role "maintain" and `read` for "triage"

/** `get(path)` = one GET of the GitHub API, it may answer at once or later. @returns {Promise<boolean|null>} null = GitHub did not say, so nobody is let in, but nobody is told that they may not either */
export async function mayWrite(get, repo, login) {
  if (!isLogin(login)) return false;
  const path = `/repos/${repo}/collaborators/${login}/permission`;
  try { return WRITES.includes((await get(path))?.permission); } catch (e) { return (e?.status ? e.status === 404 : /\b404\b/.test(String(e?.message).replaceAll(path, ''))) ? false : null; } // a project may be called `shop-404`
}

/** `item` = an issue or a comment, `company` = the project is in the account of a company. The answer as from `mayWrite`. */
export async function belongs(get, repo, item, { company }) {
  if (item?.author_association === 'OWNER') return true; // the project of this very person: an owner of a company is never called that
  if (!company) return INSIDE.includes(item?.author_association);
  return item?.user?.type !== 'Bot' && mayWrite(get, repo, item?.user?.login);
}
