// core/update/pr.mjs - OPTIONAL path (b): with a token that may change `.github/workflows/` (a PAT or a GitHub App token the person added as the secret
// TEAMWAIN_UPDATE_TOKEN) the update is a ready pull request instead of an issue. The token is only handed to the client; it is never printed or put into a text.
// The pull request is never merged here (the person merges it). Any error is thrown: the caller falls back to the issue.
import { MAX_FILES } from './constants.mjs';
import { rewritePins } from './version.mjs';
import { updateCommitMessage, updatePrBody, updatePrTitle } from './plan.mjs';
import { openPlannedPr } from './sync-pr.mjs';

/**
 * The pins only. The branch and PR rules are those of the full sync (`openPlannedPr`): foreign content in the branch is never taken over.
 * @param {{ gh: { call: Function }, repo: string, base: string, files: { name: string, text: string }[], release: { tag: string, sha?: string|null, olderShas?: Set<string>, url?: string, body?: string }, lang: string, again?: boolean }} o `files` = only the files that change; `release.sha` moves SHA pins (T24a)
 * @returns {Promise<{ action: 'exists'|'created', number: number, differs?: boolean }>}
 */
export async function openUpdatePr({ gh, repo, base, files, release, lang, again }) {
  const ops = files.slice(0, MAX_FILES).flatMap((f) => {
    const text = rewritePins(f.text, release.tag, { latestSha: release.sha, olderShas: release.olderShas });
    return text === f.text ? [] : [{ op: 'put', path: `.github/workflows/${f.name}`, text, existing: true }];
  });
  return openPlannedPr({
    gh, repo, base, tag: release.tag, ops, lang, again, message: updateCommitMessage(release.tag, lang),
    pull: () => ({ title: updatePrTitle(release.tag, lang), body: updatePrBody({ release, lang }) }),
  });
}
