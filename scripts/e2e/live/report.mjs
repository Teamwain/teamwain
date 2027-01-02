// scripts/e2e/live/report.mjs - T22a (#420): the result goes into ONE issue of the development repository ("Živý test"): its comment with our marker is UPDATED by every run, never a new comment.
// Uses the GITHUB_TOKEN of the run (issues: write) - NOT E2E_TOKEN.
import { COMMENT_MARKER, ISSUE_TITLE } from './constants.mjs';

/** @param {{ request: Function }} api client of the development repository @returns {Promise<{ issue: number, comment: number, created: boolean }>} */
export async function publishReport(api, { repo, body, marker = COMMENT_MARKER }) {
  const issues = await api.request('GET', `/repos/${repo}/issues?state=open&per_page=100`);
  let issue = (issues.data ?? []).find((i) => !i.pull_request && i.title === ISSUE_TITLE);
  if (!issue) issue = (await api.request('POST', `/repos/${repo}/issues`, { title: ISSUE_TITLE, body: 'Result of the live test of the profiles (workflow `e2e-live`). The comment below is updated by every run; do not edit it.' })).data;
  const comments = await api.request('GET', `/repos/${repo}/issues/${issue.number}/comments?per_page=100`);
  const mine = (comments.data ?? []).find((c) => String(c.body).includes(marker));
  if (mine) { await api.request('PATCH', `/repos/${repo}/issues/comments/${mine.id}`, { body }); return { issue: issue.number, comment: mine.id, created: false }; }
  const made = await api.request('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body });
  return { issue: issue.number, comment: made.data.id, created: true };
}
