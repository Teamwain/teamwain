// worker/src/solo-probe.mjs — T135 (#1291): one look at the app of a project. The address is never read from anywhere: it is made here from the name of the project (`<owner>.github.io/<name>/`, core/ui/status.mjs pagesUrl; a test
// keeps both the same), so nobody can send us to another site, to an IP address or into an internal network. No redirect is followed and nothing of the page is read.
const NAME = /^([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([\w.-]{1,100})$/;
export const PROBE_MS = 10_000;

/** `owner/name` -> the address of its app on GitHub Pages, or null for anything that is not a plain name of a project. */
export function appAddress(fullName) {
  const m = NAME.exec(String(fullName ?? ''));
  if (!m || /^\.+$/.test(m[2])) return null;
  const host = `${m[1].toLowerCase()}.github.io`;
  return m[2].toLowerCase() === host ? `https://${host}/` : `https://${host}/${m[2]}/`;
}

/**
 * `up` | `down` | `away` = the address leads elsewhere (an own domain, a sign-in), so we cannot tell | `limited` = the server only says that we ask too often.
 * No cookie, no sign-in; the body is thrown away unread, however big it is.
 */
export async function probe(fetchFn, url, ms = PROBE_MS) {
  let res;
  try { res = await fetchFn(url, { method: 'GET', redirect: 'manual', cache: 'no-store', headers: { Accept: 'text/html', 'User-Agent': 'teamwain-watch' }, signal: AbortSignal.timeout(ms) }); } catch { return 'down'; }
  try { await res.body?.cancel(); } catch { /* it is closed already */ }
  if (res.status === 429) return 'limited';
  if (res.status === 0 || (res.status >= 300 && res.status < 400)) return 'away';
  return res.ok ? 'up' : 'down';
}
