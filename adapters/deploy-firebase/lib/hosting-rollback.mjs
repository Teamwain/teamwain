// Ported from <upstream> scripts/deploy/lib/hosting-rollback.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// Manual rollback of a Firebase Hosting site to the previous version. Pure logic + REST calls over an INJECTED client (tests need no network).
// The sites are PROJECT DATA (upstream had them as a constant): every function takes `sites` (`{ key: siteId }`) from the caller.
//
// Firebase Hosting REST v1beta1:
//   GET  sites/{site}/channels/live/releases?pageSize=N  -> { releases: [{ name, type: DEPLOY|ROLLBACK|SITE_DISABLE, releaseTime, version: { name, status } }] }
//   POST sites/{site}/channels/live/releases?versionName=sites/{site}/versions/{id}   (the same as the Rollback button of the console)
// The docs do not guarantee the order of the list -> it is sorted by releaseTime descending (fail closed without a releaseTime).
// Hosting versions do NOT bring back functions behind `rewrites` - only static content and the hosting config.

export const API = 'https://firebasehosting.googleapis.com/v1beta1';
// The same kind of target as `name` of the approval layer (a short id, no path tricks).
export const NAME_TARGET = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const SITE_ID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const PAGE_SIZE = 50;

/** Validates the `sites` map (`{ key: siteId }`): non-empty, valid keys and site ids. */
export function checkSites(sites) {
  if (!sites || typeof sites !== 'object' || Array.isArray(sites) || !Object.keys(sites).length) throw new Error('sites (key -> hosting site id) must be a non-empty object');
  for (const [k, v] of Object.entries(sites)) {
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(k) || typeof v !== 'string' || !SITE_ID_RE.test(v)) throw new Error(`site "${k}": the key or the site id is not valid`);
  }
  return sites;
}

export function siteOf(siteKey, sites) {
  checkSites(sites);
  if (!Object.hasOwn(sites, siteKey)) throw new Error(`unknown site "${siteKey}" (allowed: ${Object.keys(sites).join(', ')})`);
  return sites[siteKey];
}

/** Newest release first. A release without releaseTime is an error (the order would be a guess). */
export function sortReleases(releases) {
  if (!Array.isArray(releases)) throw new Error('the releases.list answer has no releases array');
  for (const r of releases) if (!r?.releaseTime || Number.isNaN(Date.parse(r.releaseTime))) throw new Error(`release ${r?.name ?? '?'} has no valid releaseTime`);
  return [...releases].sort((a, b) => Date.parse(b.releaseTime) - Date.parse(a.releaseTime));
}

/**
 * `releases` sorted newest first -> { current, target, targetTime }.
 * current = the live version (releases[0]); target = the first older release with another version, FINALIZED, not SITE_DISABLE.
 * After a ROLLBACK releases[0] is the restored version, so the target is the version BEFORE it. No candidate = an error.
 */
export function pickTarget(releases) {
  if (!Array.isArray(releases) || releases.length === 0) throw new Error('no release - nowhere to go back');
  const top = releases[0];
  if (top.type === 'SITE_DISABLE') throw new Error('the site is disabled (SITE_DISABLE) - no rollback, handle it manually');
  const current = top.version?.name;
  if (!current) throw new Error('the live release has no version.name');
  const hit = releases.slice(1).find((r) => r.type !== 'SITE_DISABLE' && r.version?.name && r.version.name !== current && r.version.status === 'FINALIZED');
  if (!hit) throw new Error('no previous FINALIZED version different from the live one - nowhere to go back');
  return { current, target: hit.version.name, targetTime: hit.releaseTime };
}

/** The version id from `sites/{site}/versions/{id}`; another site or shape = an error. */
export function versionId(site, versionName) {
  const m = /^sites\/([^/]+)\/versions\/([^/]+)$/.exec(String(versionName));
  if (!m || m[1] !== site) throw new Error(`version "${versionName}" does not belong to the site ${site}`);
  return m[2];
}

/** The approval target `<site key>-<version id>` (kind `name`) - binds the site AND the exact version. */
export function approvalTarget(siteKey, versionName, sites) {
  const t = `${siteKey}-${versionId(siteOf(siteKey, sites), versionName)}`;
  if (!NAME_TARGET.test(t)) throw new Error(`the approval target "${t}" does not pass the kind name`);
  return t;
}

async function call(fetchImpl, token, method, url) {
  if (!token) throw new Error('the access token is missing');
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl was not injected (there is no default client: fail closed)');
  const res = await fetchImpl(url, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) });
  if (!res.ok) {
    let msg = '';
    try { msg = String((await res.json())?.error?.message ?? '').slice(0, 200); } catch { /* a body without JSON */ }
    // Only the method, the path without the query and the code go into the error - never headers or the token.
    throw new Error(`Hosting API ${method} ${url.split('?')[0].replace(API, '')} -> HTTP ${res.status}${msg ? ` (${msg.replaceAll(token, '***')})` : ''}`);
  }
  return res.json();
}

export async function listLive(fetchImpl, token, site) {
  const body = await call(fetchImpl, token, 'GET', `${API}/sites/${site}/channels/live/releases?pageSize=${PAGE_SIZE}`);
  return sortReleases(body?.releases ?? []);
}

/** A dry run: GET only. */
export async function plan({ fetchImpl, token, siteKey, sites }) {
  const site = siteOf(siteKey, sites);
  const picked = pickTarget(await listLive(fetchImpl, token, site));
  return { site, ...picked, approval: approvalTarget(siteKey, picked.target, sites) };
}

/** A real run: GET again -> the target must be exactly `expect` (else the state changed, a new approval is needed) -> one POST -> GET and verify the live version is the target. */
export async function apply({ fetchImpl, token, siteKey, sites, expect }) {
  const p = await plan({ fetchImpl, token, siteKey, sites });
  if (!expect || p.approval !== expect) throw new Error(`the state changed, a new approval is needed: the target is ${p.approval}, approved ${expect || '(nothing)'}`);
  const created = await call(fetchImpl, token, 'POST', `${API}/sites/${p.site}/channels/live/releases?versionName=${encodeURIComponent(p.target)}`);
  const live = (await listLive(fetchImpl, token, p.site))[0]?.version?.name;
  if (live !== p.target) throw new Error(`after the rollback the live version is ${live ?? '(none)'}, ${p.target} was expected`);
  return { ...p, release: created?.name ?? null };
}
