// core/ui/waitlist.mjs — T27 (#461): the public test of demand for the hosted / team branch.
// Counts only: stars of the public repository and open `waitlist` issues per branch (from the dropdown of .github/ISSUE_TEMPLATE/waitlist.yml). No names, no text of the issues.
import { t } from '#core/i18n/index.mjs';
export const WAITLIST_REPO = 'teamwain/teamwain';
export const WAITLIST_LABEL = 'waitlist';
export const WAITLIST_PAGE_LIMIT = 10;
/** Dropdown option of the form -> key of the branch in the counts. */
export const WAITLIST_BRANCH_LABELS = Object.freeze([['Hosted / Team', 'hosted-team'], ['Existing app', 'existing-app']]);
const BRANCH_RE = /###\s*Which branch are you interested in\?[^\n]*\n+\s*([^\n]+)/i;

/** The branch of a waitlist issue from its form body, or null (an unknown value is not counted). */
export function waitlistBranch(body) {
  const value = BRANCH_RE.exec(String(body ?? ''))?.[1]?.trim() ?? '';
  return WAITLIST_BRANCH_LABELS.find(([label]) => label.toLowerCase() === value.toLowerCase())?.[1] ?? null;
}

/** The one line of the weekly report ("Waitlist: hosted/team N, existing app M, stars S") in a language; null = GitHub could not be read (no line, never a made-up number). */
export function waitlistLine(stats, lang) {
  if (!stats) return null;
  return t('ui.waitlist.line', { hosted: stats.branches['hosted-team'], existing: stats.branches['existing-app'], stars: stats.stars ?? '?' }, lang);
}

/**
 * @param {{ api: Function, repo?: string }} o `api(method, path)` = the GitHub client of the caller (JSON).
 * @returns {Promise<{ stars: number|null, branches: Record<string, number>, total: number }|null>} null when GitHub cannot be read (the report then has no line).
 */
export async function waitlistStats({ api, repo = WAITLIST_REPO }) {
  try {
    const info = await api('GET', `/repos/${repo}`);
    const stars = Number.isInteger(info?.stargazers_count) && info.stargazers_count >= 0 ? info.stargazers_count : null;
    const branches = Object.fromEntries(WAITLIST_BRANCH_LABELS.map(([, key]) => [key, 0]));
    for (let page = 1; page <= WAITLIST_PAGE_LIMIT; page += 1) {
      const list = await api('GET', `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(WAITLIST_LABEL)}&per_page=100&page=${page}`);
      const items = Array.isArray(list) ? list : [];
      for (const item of items) {
        if (item.pull_request) continue;
        const branch = waitlistBranch(item.body);
        if (branch) branches[branch] += 1;
      }
      if (items.length < 100) break;
    }
    const total = Object.values(branches).reduce((a, b) => a + b, 0);
    return { stars, branches, total };
  } catch {
    return null;
  }
}
