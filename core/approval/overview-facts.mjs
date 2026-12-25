// core/approval/overview-facts.mjs — T86b3 (#976): reads from GitHub what `decideApproval` judges. GET only. A read that fails leaves its fact out, and a missing fact is a "no".
import { computePrRisk } from '#core/risk/pr-risk.mjs';
import { isTeam, refsAuthors } from './team.mjs';
import { PAGE } from './overview-approval.mjs';

const SHA_RE = /^[0-9a-f]{40}$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = async (fn) => { try { return await fn(); } catch { return undefined; } };

/** The files and the risk of exactly `sha` against exactly `mainSha`: both are commits, so what is read here cannot change under our hands (the list of the pull request can). */
export async function readChange(gh, { number, sha, mainSha, riskConfig }) {
  if (!SHA_RE.test(sha ?? '') || !SHA_RE.test(mainSha ?? '')) return undefined;
  return quiet(async () => {
    const cmp = await gh.call('GET', `/compare/${mainSha}...${sha}`);
    const fixed = { raw: gh.raw, paginate: async () => cmp.files, call: async (method, path) => (path === `/compare/${mainSha}...${sha}` ? cmp : gh.call(method, path)) };
    const risk = await computePrRisk(fixed, { number, base: { ref: mainSha }, head: { sha } }, { riskConfig });
    return { sha, mainSha, files: cmp.files, risk };
  });
}

/** GitHub works out whether a change can be merged only when asked, so the first answer may be "not known yet". */
async function readPull(gh, number, wait) {
  let pr;
  for (let i = 0; i < 5; i += 1) {
    pr = await gh.call('GET', `/pulls/${number}`);
    if (pr?.merged === true || pr?.state !== 'open' || typeof pr?.mergeable === 'boolean') break;
    await wait(2000);
  }
  return pr;
}

/**
 * All facts for one approval. `before` = the facts of the first check: the change itself (two fixed commits) is not read twice, everything a person or an AI could have changed is.
 * @param {{ repo: string, defaultBranch: string, trust: object, settingsSha: string, settingsPaths: string[], riskConfig: object|null, number: number, commentId: number }} o the settings come from the checkout of the default branch
 */
export async function collect(gh, o, { before, now = Date.now, wait = sleep } = {}) {
  const get = (path) => quiet(() => gh.call('GET', path));
  const first = await quiet(() => readPull(gh, o.number, wait));
  const sha = SHA_RE.test(first?.head?.sha ?? '') ? first.head.sha : null;
  const main = async () => (await get(`/git/ref/heads/${o.defaultBranch}`))?.object?.sha;
  // read once: `decideApproval` refuses a change that was read for another version or against another default branch
  const change = before ? before.change : await readChange(gh, { number: o.number, sha, mainSha: await main(), riskConfig: o.riskConfig });
  const comment = await get(`/issues/comments/${o.commentId}`);
  const login = comment?.user?.login;
  // the last reads before the decision: everything that can still change
  const [again, access, checks, statuses, runs, comments, authors, pr, mainSha] = await Promise.all([
    get(`/issues/comments/${o.commentId}`),
    typeof login === 'string' ? get(`/collaborators/${encodeURIComponent(login)}/permission`) : undefined,
    sha ? get(`/commits/${sha}/check-runs?filter=latest&per_page=${PAGE}`) : undefined,
    sha ? get(`/commits/${sha}/status?per_page=${PAGE}`) : undefined,
    sha ? get(`/actions/runs?head_sha=${sha}&per_page=${PAGE}`) : undefined,
    get(`/issues/${o.number}/comments?per_page=${PAGE}`),
    isTeam(o.trust) ? quiet(() => refsAuthors(gh, first?.body)) : null,
    get(`/pulls/${o.number}`),
    main(),
  ]);
  return { ...o, now: now(), readSha: sha, comment: again, access, checks, statuses, runs, comments, authors, pr, mainSha, change };
}
