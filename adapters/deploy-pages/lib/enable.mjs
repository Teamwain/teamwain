// Switches GitHub Pages on for the repository with the source "GitHub Actions" (T10d, #256, step 5). `gh` is the client of core/github/gh.mjs (injected, so tests open no socket).
// A refusal (403: the token may not administer the repository; 422/409: Pages cannot be created) is not an error of the wizard: the result is `manual` with the page of the settings.
import { SETTINGS_URL } from './options.mjs';

/** @returns {Promise<{ status: 'already'|'enabled'|'manual'|'other-source', url: string, settings: string }>} `url` = the address of the site when known */
export async function enablePages(gh, repo) {
  const settings = SETTINGS_URL(repo);
  const path = `/repos/${repo}/pages`;
  try {
    const cur = await gh.call('GET', path);
    if (cur?.build_type === 'workflow') return { status: 'already', url: cur.html_url ?? '', settings };
    return { status: 'other-source', url: cur?.html_url ?? '', settings }; // another source is the project's own choice: never switched silently
  } catch (e) {
    if (e?.status !== 404) return { status: 'manual', url: '', settings };
  }
  try {
    const made = await gh.call('POST', path, { build_type: 'workflow' });
    return { status: 'enabled', url: made?.html_url ?? '', settings };
  } catch { return { status: 'manual', url: '', settings }; }
}

/** Read-only state for doctor: `on` (source = workflow), `off` (404), `other` (another source), `unreadable`. */
export async function pagesState(gh, repo) {
  try {
    const cur = await gh.call('GET', `/repos/${repo}/pages`);
    return { state: cur?.build_type === 'workflow' ? 'on' : 'other', url: cur?.html_url ?? '' };
  } catch (e) { return e?.status === 404 ? { state: 'off', url: '' } : { state: 'unreadable', url: '', status: e?.status ?? 'error' }; }
}
