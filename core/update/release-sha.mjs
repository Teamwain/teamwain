// core/update/release-sha.mjs - T24a (#565): the commit of a release tag of the public teamwain repo, for projects that pin teamwain to a SHA.
// Public API without a token; an annotated tag (every release made by scripts/release/publish-public.mjs) is peeled to its commit.
// Any failure = null: the caller then leaves SHA pins alone (as before T24a) and says so; GitHub being down must not turn a project red.
import { TAG_PAGES, TAG_PAGE_SIZE, tagListUrl, tagObjectUrl, tagRefUrl } from './constants.mjs';
import { SHA_PIN, compareTags } from './version.mjs';

const HEADERS = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'teamwain-update' };

/** @returns {Promise<string|null>} the 40-hex commit the tag points to */
export async function releaseCommit(tag, fetchImpl = fetch) {
  const get = async (url) => { const res = await fetchImpl(url, { headers: HEADERS }); return res.ok ? res.json() : null; };
  try {
    const ref = await get(tagRefUrl(tag));
    let obj = ref?.object;
    if (obj?.type === 'tag') obj = (await get(tagObjectUrl(obj.sha)))?.object;
    return obj?.type === 'commit' && SHA_PIN.test(obj.sha ?? '') ? obj.sha : null;
  } catch { return null; }
}

/** The commits of the releases older than `latest` (the list gives each tag with its commit, annotated ones already peeled). Unreadable = null. */
export async function olderReleaseCommits(latest, fetchImpl = fetch) {
  const shas = new Set();
  try {
    for (let page = 1; page <= TAG_PAGES; page += 1) {
      const res = await fetchImpl(tagListUrl(page), { headers: HEADERS });
      const list = res.ok ? await res.json() : null;
      if (!Array.isArray(list)) return null;
      for (const t of list) if (compareTags(t?.name, latest) === -1 && SHA_PIN.test(t.commit?.sha ?? '')) shas.add(t.commit.sha);
      if (list.length < TAG_PAGE_SIZE) break;
    }
    return shas;
  } catch { return null; }
}
