// What happens around a published or removed preview (T52b, #587): start the Pages deploy, the one comment under the PR, and the list of open PRs for the weekly sweep.
// GitHub REST only, through the injected client (`gh.call` / `gh.paginate`, the token of the job). No project code, no checkout.
import { prNumber } from './preview.mjs';

/** Hidden marker of the one comment of the bot under a PR (found again on the next push, so the comment is updated and never doubled). */
export const COMMENT_MARKER = '<!-- teamwain-pr-preview -->';
export const BOT_LOGIN = 'github-actions[bot]';
/** The workflow file of the Pages deploy (rendered next to pr-preview.yml). */
export const DEPLOY_WORKFLOW = 'deploy-pages.yml';
const REF_RE = /^(?!\/)(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._\/-]{1,100}(?<![/.])$/;

/** A branch name that is safe to put into the dispatch request (plain characters, no `..`, no leading or trailing slash); else `null`. */
export const safeRef = (v) => (REF_RE.test(String(v ?? '')) && !String(v).startsWith('-') ? String(v) : null);

/** Starts `deploy-pages.yml` on the DEFAULT branch (production is always built from it; a PR branch is never the ref). Pages runs one deploy at a time (`concurrency: pages`, a started one is never cancelled). */
export async function dispatchDeploy(gh, ref) {
  const r = safeRef(ref);
  if (!r) throw new Error('the branch for the deploy is not a plain branch name');
  await gh.call('POST', `/actions/workflows/${DEPLOY_WORKFLOW}/dispatches`, { ref: r });
  return r;
}

/** Writes or updates the ONE comment of the bot (identified by the marker AND the bot as author - a text of somebody else is never edited). @returns {'created'|'updated'|'same'} */
export async function upsertComment(gh, number, text, marker = COMMENT_MARKER) {
  if (!prNumber(number)) throw new Error('the number of the pull request is not valid');
  const body = `${marker}\n${text}`;
  const comments = await gh.paginate(`/issues/${number}/comments`);
  const mine = comments.find((c) => c?.user?.login === BOT_LOGIN && typeof c.body === 'string' && c.body.startsWith(marker));
  if (!mine) { await gh.call('POST', `/issues/${number}/comments`, { body }); return 'created'; }
  if (mine.body === body) return 'same';
  await gh.call('PATCH', `/issues/comments/${mine.id}`, { body });
  return 'updated';
}

/** Numbers of all open pull requests (any origin). Throws when the list is too long to read in full: the sweep must never delete on a cut-off list. */
export async function openPrNumbers(gh) {
  const prs = await gh.paginate('/pulls?state=open', { strict: true });
  return new Set(prs.map((p) => String(p?.number)).filter((n) => prNumber(n)));
}
