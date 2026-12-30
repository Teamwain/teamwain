// core/mobile/create-tag.mjs: the only place that writes a tag (T95c2, #924). It only ever CREATES: no update, no delete, no force; an existing tag ends it, even one on the right commit.

const refPath = (tag) => `/git/ref/tags/${tag.split('/').map(encodeURIComponent).join('/')}`;

/** The commit a (lightweight) tag points to, null = no such tag; anything else throws. */
export async function tagSha(gh, tag) {
  const r = await gh.raw('GET', refPath(tag));
  if (r.status === 404) return null;
  if (r.status !== 200 || r.data?.ref !== `refs/tags/${tag}`) throw new Error(`the tag cannot be read (HTTP ${r.status})`);
  return r.data.object?.type === 'commit' ? r.data.object.sha : 'other';
}

/** GitHub limits the number of requests with 429, sometimes with 403 and a sentence about it. */
const isBusy = (r) => r.status === 429 || (r.status === 403 && /rate limit/i.test(String(r.data?.message ?? '')));

/**
 * @param {{ tag: string, sha: string }} o an ALREADY verified approval (`checkApproved`)
 * @returns {{ ok: boolean, reason?: 'tagExists'|'tagRefused'|'tagBusy'|'tagFailed' }} `tagRefused` = GitHub said no and there is no tag; `tagBusy` = too many requests, it says nothing about the rules of the project; `tagFailed` = nobody knows
 */
export async function createTag(gh, { tag, sha }) {
  if (await tagSha(gh, tag) !== null) return { ok: false, reason: 'tagExists' };
  // A lost connection or an error of the server says nothing about the result, so the tag is read again: it may be there and the build may already run.
  let r;
  try { r = await gh.raw('POST', '/git/refs', { ref: `refs/tags/${tag}`, sha }); } catch { r = { status: 0 }; }
  if (r.status === 201 && r.data?.object?.sha === sha) return { ok: true };
  let now;
  try { now = await tagSha(gh, tag); } catch { return { ok: false, reason: 'tagFailed' }; }
  // A clear "no" (4xx) never counts as ours: a tag that is there anyway was made by somebody faster. GitHub never overwrites here.
  if (r.status >= 400 && r.status < 500) return { ok: false, reason: now !== null ? 'tagExists' : isBusy(r) ? 'tagBusy' : 'tagRefused' };
  return now === sha ? { ok: true } : { ok: false, reason: 'tagFailed' };
}
