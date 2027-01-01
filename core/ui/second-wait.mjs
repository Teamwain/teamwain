// core/ui/second-wait.mjs — T252 (#1563): "waits for the second AI since …" and "there was no second look" at a change in the overview. Asked only while the add-on runs.
// The document is public: a sentence of ours and a time get out, never a text or a login of a comment. What cannot be read is left out, never guessed.
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { progressOf } from '#core/approval/second-review.mjs';
import { reviewOf } from './second-look.mjs';

const LOCALE = Object.freeze({ cs: 'cs-CZ', en: 'en-GB', de: 'de-DE' });

/** Day and time for people in the zone of the project; an unknown zone = UTC, and it says so. */
export function whenText(ms, timeZone, lang) {
  const say = (zone) => new Date(ms).toLocaleString(LOCALE[lang], { timeZone: zone, day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  try { if (timeZone) return say(timeZone); } catch { /* not a zone */ }
  return `${say('UTC')} UTC`;
}

/**
 * The sentence in every language, or null (nobody asked, the answer is here, or something could not be read whole).
 * @param {object} o `get(path)` = one GET, null when it fails; `comments` = the page already read; `second` = `secondOf(config)`
 */
export async function secondWait({ get, repo, number, comments, sha, trust, secondAccount, second, now, timeZone, pageSize }) {
  const whole = (list) => Array.isArray(list) && list.length < pageSize;
  if (!sha || !whole(comments)) return null;
  const about = { comments, settings: second, head: sha, actors: trust?.actors, now };
  if (progressOf(about).state === 'none') return null;
  const [reviews, reviewComments] = await Promise.all(['reviews', 'comments'].map((what) => get(`/repos/${repo}/pulls/${number}/${what}?per_page=${pageSize}`)));
  if (!whole(reviews) || !whole(reviewComments)) return null;
  const { state, since, until } = progressOf({ ...about, reviews, reviewComments });
  const review = reviewOf(comments, { sha, trust, secondAccount });
  if (review ? state !== 'missed' || !(Date.parse(review.created_at) >= until) : !['wait', 'missed'].includes(state)) return null; // a review from before the end of the time did not wait
  return Object.fromEntries(LANGUAGES.map((l) => [l, t(`overview.second.${state}`, { when: whenText(since, timeZone, l) }, l)]));
}
