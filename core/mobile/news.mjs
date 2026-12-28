// core/mobile/news.mjs: what is new in a version, read from GitHub (T95c2 #924, shared with the trial since T95d1 #925).
import { plain } from './question.mjs';
import { previousTag } from './tag.mjs';

export const tagsOf = async (gh) => (await gh.paginate('/tags', { strict: true })).map((x) => x.name);

/** What is new since the last older version: a link and a number for the message; the titles (text of other people) only for the summary of the run, never next to a button. */
export async function whatIsNew({ gh, settings }, { version, tags, sha }) {
  const before = previousTag({ version, tags, pattern: settings.tagPattern });
  if (!before) return {};
  const r = await gh.raw('GET', `/compare/${encodeURIComponent(before)}...${sha}`);
  const compareUrl = `https://github.com/${gh.repo}/compare/${encodeURIComponent(before)}...${sha}`;
  if (r.status !== 200 || !Number.isInteger(r.data?.total_commits)) return { compareUrl };
  return { compareUrl, changes: r.data.total_commits, titles: (r.data.commits ?? []).slice(-50).map((c) => plain(String(c?.commit?.message ?? '').split('\n')[0], 100)) };
}
