#!/usr/bin/env node
// T27 (#461): the weekly waitlist line (public repo: stars + open `waitlist` issues per branch) for the run summary of the weekly workflow. Counts only; READ-only GitHub API.
// Env: GITHUB_TOKEN (optional, raises the rate limit). Output: one line per language (stdout; the workflow appends it to $GITHUB_STEP_SUMMARY). No GitHub answer = a notice, exit 0.
import { LANGUAGES } from '#core/i18n/index.mjs';
import { WAITLIST_REPO, waitlistLine, waitlistStats } from '#core/ui/waitlist.mjs';

/** GET-only client of the public repo (the path must stay under it). */
export const makeReadApi = ({ token, fetchImpl = fetch } = {}) => async (method, path) => {
  if (method !== 'GET' || !path.startsWith(`/repos/${WAITLIST_REPO}`)) throw new Error(`read only, ${WAITLIST_REPO} only: ${method} ${path}`);
  const res = await fetchImpl(`https://api.github.com${path}`, { headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
  return res.json();
};

/** @returns {Promise<string[]>} one line per language, or [] when GitHub could not be read */
export async function waitlistReport({ api }) {
  const stats = await waitlistStats({ api });
  return stats ? LANGUAGES.map((l) => `- ${waitlistLine(stats, l)}`) : [];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const lines = await waitlistReport({ api: makeReadApi({ token: process.env.GITHUB_TOKEN }) });
  if (lines.length) console.log(lines.join('\n'));
  else console.log('::notice title=Waitlist::GitHub could not be read, no line this week.');
}
