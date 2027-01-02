// Is an app out there already? (T263, #1597) Asked only when the build left no first page: publishing then would replace the whole site, so the app would disappear from its address.
// The published site itself is the evidence (a site with the dashboard only has no first page). What cannot be read is `unknown`, never `none`.
import { CATALOG, CONFIG_PROFILE_IDS } from '#core/profiles/catalog.mjs';
import { siteUrl } from './preview.mjs';

/** How the app of a profile is tried out (`preview` of the catalog) when it has no web build at all: nothing to open, an APK, a simulator. */
const NOT_WEB = Object.freeze(['none', 'apk', 'simulator']);
/** Profiles whose app can never be on the Pages address. Every other one (also `expo` and `flutter`, which export a web) may be there, so there "nobody could look" is never read as "no app". */
export const NO_WEB_PROFILES = Object.freeze(CONFIG_PROFILE_IDS.filter((id) => NOT_WEB.includes(CATALOG[id].preview)));

const TRIES = 3;
const TIMEOUT_MS = 10000;
const PAUSE_MS = 2000;

/** Status of a GET past the caches, or 0 when there is no usable answer. A server error is asked again. */
async function statusOf(url, { fetchPage, pause }) {
  let status = 0;
  for (let i = 0; i < TRIES; i += 1) {
    if (i) await new Promise((r) => { setTimeout(r, pause); });
    try {
      const u = new URL(url);
      u.searchParams.set('teamwain', String(Date.now()));
      const r = await fetchPage(u.toString(), { redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
      status = Number(r?.status) || 0;
      await r?.body?.cancel?.();
      if (status > 0 && status < 500 && status !== 429) return status;
    } catch { status = 0; }
  }
  return status;
}

/**
 * @param {{ gh?: { call: Function } | null, repo: string, domain?: string, fetchPage?: Function, pause?: number }} o `gh` = null: no token, only the address is asked
 * @returns {Promise<'live'|'none'|'private'|'unknown'>} `private` = the site is behind a sign-in (GitHub Enterprise), so nobody can look from here
 */
export async function liveApp({ gh = null, repo, domain, fetchPage = globalThis.fetch, pause = PAUSE_MS }) {
  let url = siteUrl({ repo, domain });
  if (gh) {
    try {
      const site = await gh.call('GET', `/repos/${repo}/pages`);
      if (site?.public === false) return 'private';
      if (/^https?:\/\//.test(String(site?.html_url ?? ''))) url = site.html_url; // where it is now; the domain of the config may not be switched on yet
    } catch (e) { return e?.status === 404 ? 'none' : 'unknown'; }
  }
  const status = await statusOf(url, { fetchPage, pause });
  if (status >= 200 && status < 300) return 'live';
  return status === 404 ? 'none' : 'unknown';
}
