// Ported from <upstream> scripts/ops/lib/head-facts.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md): ONLY `resolveRealHead` + `MAX_MERGE_STEPS`.
// The rest of head-facts (facts for the head, dispatcher decisions) belongs to the Dispatcher (#54).
// Port change (T2g2b): the default `master` is gone - `defaultBranch` is REQUIRED (project.defaultBranch); a missing / invalid one is an error, never a guess.
//
// POUCENI(#1004): the derived head is a cheap heuristic over the API (not a merge-tree fingerprint). Anything unclear (API error, 2nd parent outside the default branch,
// more than 5 steps) = strict `[H]`, i.e. the behaviour before the heuristic. Test: core/train/__tests__/real-head.test.mjs.
import { validBranch } from '#core/train/names.mjs';

export const MAX_MERGE_STEPS = 5;
const SHA40 = /^[0-9a-f]{40}$/;
const ms = (iso) => Date.parse(iso ?? '');
const dateOf = (commit) => commit?.commit?.committer?.date ?? null;

/**
 * Real head of a PR: from H along first parents while the commit is a merge with 2 parents and the 2nd parent is an ancestor of the default branch
 * (`GET /compare/<P2>...<default>` -> status `ahead` / `identical`, `behind_by` 0). X = the first commit that is not a merge of the default branch.
 * @param {{ call: Function }} gh  GitHub client (GET only)
 * @param {{ head: { sha: string } }} pr
 * @param {{ defaultBranch: string, headCommit?: object }} opts  `headCommit` = an already loaded `GET /commits/<H>` (saves a call)
 * @returns {Promise<{ shas: string[], date: string|null, derived: boolean }>}  strict: `{ shas: [H], date: date of H, derived: false }`
 */
export async function resolveRealHead(gh, pr, { defaultBranch, headCommit = null } = {}) {
  const master = validBranch(defaultBranch);
  if (!master) throw new Error('resolveRealHead: defaultBranch is required (project.defaultBranch)');
  const h = pr?.head?.sha;
  let headDate = dateOf(headCommit);
  const strict = () => ({ shas: SHA40.test(h ?? '') ? [h] : [], date: headDate, derived: false });
  if (!SHA40.test(h ?? '')) return strict();
  try {
    let cur = headCommit ?? await gh.call('GET', `/commits/${h}`);
    headDate = dateOf(cur);
    const shas = [h];
    for (let step = 0; step <= MAX_MERGE_STEPS; step += 1) {
      const parents = (cur?.parents ?? []).map((p) => p?.sha);
      const isMerge = parents.length === 2 && parents.every((s) => SHA40.test(s ?? ''));
      // POUCENI(#1583): derivation holds only for a CLEAN merge - a conflict-resolving merge is new code the review of X never saw (#1571).
      // Changed-file sets of the branch side and the default-branch side must not intersect; missing / truncated files or an API error = strict [H].
      const masterMerge = isMerge && await onMaster(gh, parents[1], master) && await cleanMerge(gh, parents[0], parents[1]);
      if (!masterMerge) {
        // H itself is not a merge of the default branch -> strict; otherwise X = this commit (the first one that is not).
        if (shas.length === 1) return strict();
        const date = dateOf(cur);
        return Number.isFinite(ms(date)) ? { shas, date, derived: true } : strict();
      }
      if (step === MAX_MERGE_STEPS) return strict(); // more than 5 merges of the default branch in a row = unclear
      cur = await gh.call('GET', `/commits/${parents[0]}`);
      if (cur?.sha && cur.sha !== parents[0]) return strict();
      shas.push(parents[0]);
    }
    return strict();
  } catch {
    return strict();
  }
}

/** Is `sha` an ancestor of the default branch (or it)? An API error propagates -> the caller falls back to strict. */
async function onMaster(gh, sha, master) {
  const cmp = await gh.call('GET', `/compare/${sha}...${encodeURIComponent(master)}`);
  return ['ahead', 'identical'].includes(cmp?.status) && cmp?.behind_by === 0;
}

const MAX_COMPARE_FILES = 300;
const filesOf = (cmp) => {
  const f = cmp?.files;
  if (!Array.isArray(f) || f.length >= MAX_COMPARE_FILES) return null;
  return f.map((x) => x?.filename).filter((n) => typeof n === 'string');
};

/** Clean merge: files merge-base -> P1 and merge-base -> P2 do not intersect. Missing / truncated `files` -> false; an API error propagates (strict). */
async function cleanMerge(gh, p1, p2) {
  const [branchSide, masterSide] = [filesOf(await gh.call('GET', `/compare/${p2}...${p1}`)), filesOf(await gh.call('GET', `/compare/${p1}...${p2}`))];
  if (!branchSide || !masterSide) return false;
  const seen = new Set(masterSide);
  return !branchSide.some((n) => seen.has(n));
}
