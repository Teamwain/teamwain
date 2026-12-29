// core/takeover/replay/reader.mjs — T94g1 (#911): the only door to GitHub for the replay of old PRs. It reads ONE repository and nothing else:
// any method but GET and any address outside the repository is refused before the network. It counts the calls and stops before the limit of GitHub is used up.
import { ghClient } from '#core/github/gh.mjs';
import { githubAddresses } from '#core/github/host.mjs';

/** Calls left for the other tools of the same account: the replay stops here and says the result is not complete. */
export const RESERVED_CALLS = 100;
/** The secondary limit of GitHub may come without `retry-after` and with calls left: only the message tells it from a missing right. */
const SECONDARY_LIMIT = /secondary rate limit/i;
const ISSUE_PATH = /^\/issues\/\d+$/;

/**
 * @param {{ token: string, repo: string, fetchImpl?: typeof fetch, backoffMs?: number }} o
 * `failures()` = how many reads ended without an answer (404 is an answer: it is not there); `stopped()` = null | 'limit'.
 */
export function createReader({ token, repo, fetchImpl = fetch, backoffMs = 2000, host }) {
  const { api } = githubAddresses(host);
  let calls = 0;
  let failures = 0;
  let low = false;
  let stopped = null;

  async function guardedFetch(url, init = {}) {
    if ((init.method ?? 'GET') !== 'GET') throw new Error('replay: only GET is allowed');
    if (!String(url).startsWith(`${api}/repos/${repo}/`)) throw new Error('replay: an address outside the repository');
    if (low) stopped = 'limit';
    if (stopped) throw new Error('replay: stopped before the limit of GitHub');
    calls += 1;
    const res = await fetchImpl(url, { ...init, redirect: 'manual' }); // a moved issue leads to another repository: 3xx is a failed read
    const left = res.headers.get('x-ratelimit-remaining');
    if (res.status === 429 || (res.status === 403 && (left === '0' || res.headers.has('retry-after') || SECONDARY_LIMIT.test(await res.clone().text())))) stopped = 'limit';
    if (left !== null && Number(left) < RESERVED_CALLS) low = true;
    return res;
  }

  const gh = ghClient({ token, repo, fetchImpl: guardedFetch, retries: 2, backoffMs, host });
  /** Counts the reads that failed for good; the caller sees the same answer or error as from `ghClient`. */
  const tracked = async (read) => {
    try {
      const r = await read();
      if (r?.ok === false && r.status !== 404) failures += 1;
      return r;
    } catch (err) {
      if (err?.status !== 404) failures += 1;
      throw err;
    }
  };
  const issues = new Map(); // one task may have many PRs
  return {
    repo,
    raw: (method, path) => tracked(() => gh.raw(method, path)),
    call: (method, path) => tracked(async () => {
      if (issues.has(path)) return issues.get(path);
      const data = await gh.call(method, path);
      if (ISSUE_PATH.test(path)) issues.set(path, data);
      return data;
    }),
    paginate: (path, opts) => tracked(() => gh.paginate(path, opts)),
    calls: () => calls,
    failures: () => failures,
    stopped: () => stopped,
  };
}
